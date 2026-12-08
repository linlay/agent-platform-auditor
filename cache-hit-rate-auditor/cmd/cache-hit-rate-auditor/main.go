package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"strings"
	"time"

	"cache-hit-rate-auditor/internal/audit"
	"cache-hit-rate-auditor/internal/server"
)

func main() {
	if err := run(os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(2)
	}
}

func run(args []string) error {
	if len(args) == 0 {
		return fmt.Errorf("usage: cache-hit-rate-auditor audit <path...> [--json] [--fail-on error|warning|none]")
	}

	command := args[0]
	rest := args[1:]
	switch command {
	case "audit", "run":
		return runAudit(rest)
	case "serve":
		return runServe(rest)
	case "rules":
		for _, rule := range audit.RuleCatalog() {
			fmt.Printf("%-46s %-7s %s\n", rule.ID, rule.Severity, rule.Title)
		}
		return nil
	default:
		return fmt.Errorf("unknown command %q; expected audit, serve, or rules", command)
	}
}

func runAudit(args []string) error {
	flagArgs, paths, err := splitFlagArgs(args)
	if err != nil {
		return err
	}
	flags := flag.NewFlagSet("audit", flag.ContinueOnError)
	var jsonOut bool
	var failOn string
	var maxFiles int
	flags.BoolVar(&jsonOut, "json", false, "print report as JSON")
	flags.StringVar(&failOn, "fail-on", "warning", "failure threshold: error, warning, or none")
	flags.IntVar(&maxFiles, "max-files", 0, "limit number of JSONL files scanned (0 means unlimited)")
	if err := flags.Parse(flagArgs); err != nil {
		return err
	}
	if len(paths) == 0 {
		return fmt.Errorf("audit requires at least one JSONL file or chats directory")
	}
	if failOn != "error" && failOn != "warning" && failOn != "none" {
		return fmt.Errorf("--fail-on must be error, warning, or none")
	}

	files, err := audit.CollectFiles(paths, maxFiles)
	if err != nil {
		return err
	}
	started := time.Now()
	report := audit.Run(files)
	report.StartedAt = started.UnixMilli()
	report.FinishedAt = time.Now().UnixMilli()

	if jsonOut {
		encoder := json.NewEncoder(os.Stdout)
		encoder.SetIndent("", "  ")
		return encoder.Encode(report)
	}
	audit.PrintHumanReport(os.Stdout, report)

	if failOn == "error" && report.Summary.Errors > 0 {
		os.Exit(1)
	}
	if failOn == "warning" && (report.Summary.Errors > 0 || report.Summary.Warnings > 0) {
		os.Exit(1)
	}
	return nil
}

func runServe(args []string) error {
	flags := flag.NewFlagSet("serve", flag.ContinueOnError)
	var addr string
	var root string
	flags.StringVar(&addr, "addr", "127.0.0.1:8098", "listen address")
	flags.StringVar(&root, "root", ".", "project root containing web/ and results/")
	if err := flags.Parse(args); err != nil {
		return err
	}
	return server.Serve(root, addr)
}

func splitFlagArgs(args []string) ([]string, []string, error) {
	var flags []string
	var paths []string
	for index := 0; index < len(args); index++ {
		arg := args[index]
		switch arg {
		case "--json":
			flags = append(flags, arg)
		case "--fail-on", "--max-files":
			if index+1 >= len(args) {
				return nil, nil, fmt.Errorf("%s requires a value", arg)
			}
			flags = append(flags, arg, args[index+1])
			index++
		default:
			if strings.HasPrefix(arg, "--fail-on=") || strings.HasPrefix(arg, "--max-files=") {
				flags = append(flags, arg)
			} else {
				paths = append(paths, arg)
			}
		}
	}
	return flags, paths, nil
}
