package audit

import (
	"bufio"
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
)

var idPattern = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9_-]{0,99}$`)
var bindingPattern = regexp.MustCompile(`\{\{([A-Za-z][A-Za-z0-9_]*)\}\}`)

func ValidID(id string) bool { return idPattern.MatchString(id) }

func ApplyBindings(step Step, bindings map[string]string) (Step, error) {
	if step.Literal {
		return step, nil
	}
	var missing string
	expand := func(value string) string {
		return bindingPattern.ReplaceAllStringFunc(value, func(token string) string {
			key := token[2 : len(token)-2]
			if bound := bindings[key]; bound != "" {
				return bound
			}
			missing = key
			return token
		})
	}
	step.Argv = slices.Clone(step.Argv)
	for i, arg := range step.Argv {
		step.Argv[i] = expand(arg)
	}
	step.Stdin = expand(step.Stdin)
	step.Checks = slices.Clone(step.Checks)
	for i, check := range step.Checks {
		if value, ok := check.Value.(string); ok {
			step.Checks[i].Value = expand(value)
		}
	}
	if missing != "" {
		return step, fmt.Errorf("缺少本用例绑定 %s", missing)
	}
	return step, nil
}

func LoadSuites(dir string) ([]Suite, error) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	var suites []Suite
	ids := map[string]bool{}
	for _, entry := range entries {
		if !entry.IsDir() {
			continue
		}
		root := filepath.Join(dir, entry.Name())
		data, err := os.ReadFile(filepath.Join(root, "testset.json"))
		if err != nil {
			return nil, err
		}
		var suite Suite
		if err = json.Unmarshal(data, &suite); err != nil {
			return nil, err
		}
		if !ValidID(suite.ID) || ids[suite.ID] || suite.Title == "" || !slices.Contains([]string{"fixture", "instance", "workspace"}, suite.Environment) {
			return nil, fmt.Errorf("invalid testset: %s", entry.Name())
		}
		ids[suite.ID] = true
		data, err = os.ReadFile(filepath.Join(root, "cases.jsonl"))
		if err != nil {
			return nil, err
		}
		scan := bufio.NewScanner(bytes.NewReader(data))
		scan.Buffer(make([]byte, 4096), 1<<20)
		caseIDs := map[string]bool{}
		for line := 1; scan.Scan(); line++ {
			if len(bytes.TrimSpace(scan.Bytes())) == 0 {
				continue
			}
			var c Case
			err = json.Unmarshal(scan.Bytes(), &c)
			if err == nil && caseIDs[c.ID] {
				err = fmt.Errorf("duplicate case %s", c.ID)
			}
			if err == nil {
				for i, sample := range c.Samples {
					if !safeSample(sample.Path) {
						err = fmt.Errorf("invalid sample path")
						break
					}
					sampleFile := filepath.Join(root, "samples", filepath.FromSlash(sample.Path))
					real, resolveErr := filepath.EvalSymlinks(sampleFile)
					if resolveErr != nil {
						err = resolveErr
						break
					}
					sampleRoot, resolveErr := filepath.EvalSymlinks(filepath.Join(root, "samples"))
					if resolveErr != nil || !strings.HasPrefix(real, sampleRoot+string(filepath.Separator)) {
						err = fmt.Errorf("sample outside testset: %s", sample.Path)
						break
					}
					info, statErr := os.Stat(real)
					if statErr != nil || !info.Mode().IsRegular() || info.Size() > 2<<20 {
						err = fmt.Errorf("invalid sample: %s", sample.Path)
						break
					}
					c.Samples[i].Data, err = os.ReadFile(real)
					if err != nil {
						break
					}
				}
			}
			if err == nil {
				err = ValidateCase(&c)
			}
			if err != nil {
				return nil, fmt.Errorf("%s cases.jsonl:%d: %w", suite.ID, line, err)
			}
			caseIDs[c.ID] = true
			suite.Cases = append(suite.Cases, c)
		}
		if err = scan.Err(); err != nil {
			return nil, err
		}
		if len(suite.Cases) == 0 {
			return nil, fmt.Errorf("empty testset %s", suite.ID)
		}
		suites = append(suites, suite)
	}
	return suites, nil
}

func safeSample(name string) bool {
	return fs.ValidPath(name) && name != "." && path.Clean(name) == name &&
		!strings.ContainsAny(name, "\\:\x00\r\n") && len(name) <= 180
}

func ValidateCase(c *Case) error {
	if !ValidID(c.ID) || c.Title == "" || len(c.Steps) == 0 || len(c.Steps) > 12 {
		return fmt.Errorf("invalid case")
	}
	files := map[string]bool{}
	total := 0
	for i := range c.Samples {
		sample := &c.Samples[i]
		if !safeSample(sample.Path) || files[strings.ToLower(sample.Path)] || len(sample.Data) > 2<<20 {
			return fmt.Errorf("invalid or duplicate sample %q", sample.Path)
		}
		files[strings.ToLower(sample.Path)] = true
		sample.Size = len(sample.Data)
		sample.SHA256 = fmt.Sprintf("%x", sha256.Sum256(sample.Data))
		total += sample.Size
	}
	if total > 5<<20 {
		return fmt.Errorf("samples exceed 5 MiB")
	}
	known := map[string]string{"agent": "test-agent", "request": "test-request"}
	for _, step := range c.Steps {
		expanded, err := ApplyBindings(step, known)
		if err != nil {
			return err
		}
		if err = validateStep(expanded, files); err != nil {
			return err
		}
		for key, field := range step.Bind {
			if !ValidID(key) || known[key] != "" || !slices.Contains([]string{"identity.chatId", "identity.runId", "identity.awaitingId", "identity.requestId", "json.canExecute"}, field) {
				return fmt.Errorf("invalid binding %s", key)
			}
			known[key] = "bound-value"
		}
	}
	return nil
}

func validateStep(step Step, files map[string]bool) error {
	if len(step.Argv) == 0 || len(step.Argv) > 80 || len(step.Stdin) > 1<<20 || len(step.Checks) > 120 {
		return fmt.Errorf("invalid step size")
	}
	command := step.Argv[0]
	if !slices.Contains([]string{"query", "execute", "catalog", "--version"}, command) {
		return fmt.Errorf("invalid command")
	}
	if command == "--version" && len(step.Argv) != 1 {
		return fmt.Errorf("invalid version arguments")
	}
	list := step.Argv[1:]
	if command == "catalog" && len(list) > 0 && list[0] != "--help" {
		if len(list) < 2 || !slices.Contains([]string{"agent", "model", "connector", "skill"}, list[0]) {
			return fmt.Errorf("invalid catalog resource")
		}
		switch list[1] {
		case "list":
			list = list[2:]
		case "show":
			if list[0] != "agent" || len(list) < 3 {
				return fmt.Errorf("invalid catalog show")
			}
			list = list[3:]
		default:
			return fmt.Errorf("invalid catalog action")
		}
	}
	for i := 0; i < len(list); i++ {
		arg := list[i]
		if strings.IndexByte(arg, 0) >= 0 || len(arg) > 1<<20 {
			return fmt.Errorf("invalid argument")
		}
		if arg == "--" || !strings.HasPrefix(arg, "-") {
			break
		}
		if arg == "-h" || arg == "--help" {
			continue
		}
		if !strings.HasPrefix(arg, "--") {
			return fmt.Errorf("use long flag spelling")
		}
		flag, value, eq := strings.Cut(arg, "=")
		switch flag {
		case "--editing", "--planning":
			continue
		case "--agent", "--chat", "--request-id", "--access-level", "--references", "--skills", "--message", "--model", "--format", "--timeout", "--input", "--profile", "--file", "--input-file", "--output-schema":
		default:
			return fmt.Errorf("unrecognized option %s", flag)
		}
		if !eq {
			if i+1 == len(list) {
				return fmt.Errorf("missing value for %s", flag)
			}
			i++
			value = list[i]
		}
		if flag == "--profile" && !(step.Fixture == "profile" && value == "cli-auditor-fixture") {
			return fmt.Errorf("connection profile must be configured on the server")
		}
		switch flag {
		case "--file":
			if command == "execute" {
				_, file, found := strings.Cut(value, "=")
				if !found {
					return fmt.Errorf("named file required")
				}
				value = file
			}
		case "--input-file":
			if value == "-" {
				continue
			}
		case "--output-schema":
		default:
			continue
		}
		if !files[strings.ToLower(value)] || !safeSample(value) {
			return fmt.Errorf("file %q must be a case sample", value)
		}
	}
	for _, check := range step.Checks {
		if check.Label == "" || check.Path == "" || !slices.Contains([]string{"eq", "ne", "contains", "absent", "present", "matches", "schema"}, check.Op) {
			return fmt.Errorf("invalid assertion")
		}
		if check.Op == "matches" {
			pattern, ok := check.Value.(string)
			if !ok {
				return fmt.Errorf("invalid regex")
			}
			if _, err := regexp.Compile(pattern); err != nil {
				return err
			}
		}
	}
	return nil
}
