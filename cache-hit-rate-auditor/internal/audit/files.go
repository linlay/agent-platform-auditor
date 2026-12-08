package audit

import (
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

func CollectFiles(paths []string, maxFiles int) ([]string, error) {
	var out []string
	for _, input := range paths {
		info, err := os.Stat(input)
		if err != nil {
			return nil, fmt.Errorf("stat %s: %w", input, err)
		}
		if info.IsDir() {
			entries, err := os.ReadDir(input)
			if err != nil {
				return nil, fmt.Errorf("read dir %s: %w", input, err)
			}
			for _, entry := range entries {
				if entry.IsDir() {
					continue
				}
				name := entry.Name()
				if strings.HasPrefix(name, ".") {
					continue
				}
				if strings.HasSuffix(strings.ToLower(name), ".jsonl") {
					out = append(out, filepath.Join(input, name))
				}
			}
			continue
		}
		if !strings.HasSuffix(strings.ToLower(input), ".jsonl") {
			return nil, fmt.Errorf("input is not a .jsonl file: %s", input)
		}
		out = append(out, input)
	}
	sort.Strings(out)
	if maxFiles > 0 && len(out) > maxFiles {
		out = out[:maxFiles]
	}
	return out, nil
}
