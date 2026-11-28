package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"context-compaction-auditor/internal/audit"
	"context-compaction-auditor/internal/platform"
)

func main() {
	if err := run(); err != nil {
		log.Print(err)
		os.Exit(1)
	}
}

func run() error {
	address := flag.String("listen", "127.0.0.1:5197", "local HTTP address")
	binary := flag.String("platform", "bin/agent-platform", "Platform executable")
	data := flag.String("results", "results", "results directory")
	integration := flag.Bool("integration", false, "execute all real Platform scenarios and require expected results")
	selected := flag.String("cases", "", "comma-separated integration case IDs")
	flag.Parse()
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	path, err := filepath.Abs(*binary)
	if err != nil {
		return err
	}
	suite, err := audit.LoadSuite("testsets/matrix.json")
	if err != nil {
		return err
	}
	var listener net.Listener
	if !*integration {
		host, _, err := net.SplitHostPort(*address)
		if err != nil || host != "127.0.0.1" {
			return errors.New("-listen 必须为 127.0.0.1:端口")
		}
		listener, err = net.Listen("tcp4", *address)
		if err != nil {
			return err
		}
		defer listener.Close()
	}
	store, err := audit.NewStore(*data, suite, path, platform.Run)
	if err != nil {
		return err
	}
	if *integration {
		ids := strings.FieldsFunc(*selected, func(r rune) bool { return r == ',' })
		if len(ids) == 0 {
			for _, c := range suite.Cases {
				if c.Scenario != "sample" {
					ids = append(ids, c.ID)
				}
			}
		}
		r, err := store.Start(ctx, ids, true)
		if err != nil {
			return err
		}
		fmt.Printf("运行 %s\n", r.ID)
		failed := false
		for i, result := range r.Results {
			c := r.Cases[i]
			ok := audit.Accepted(c, result) && result.Observation.Origin == "platform"
			if !ok {
				failed = true
			}
			fmt.Printf("%-32s %t  %s\n", c.ID, ok, result.Observation.Error)
			for _, check := range result.Checks {
				if check.Status != "pass" {
					fmt.Printf("  %s  %s  %v %s\n", check.ID, check.Status, check.Actual, check.Detail)
				}
			}
			if result.Semantic != nil {
				fmt.Printf("  语义 %s · %s\n", result.Semantic.Status, result.Semantic.Stage)
			}
		}
		if failed || len(r.Results) != len(r.Cases) {
			return errors.New("隔离 Platform 集成有未满足的检查")
		}
		return nil
	}
	server := &http.Server{Handler: audit.Handler(ctx, store, "dist"), ReadHeaderTimeout: 5 * time.Second}
	go func() {
		<-ctx.Done()
		shutdown, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = server.Shutdown(shutdown)
	}()
	fmt.Printf("Context Compaction Auditor  http://%s\n", listener.Addr())
	if err := server.Serve(listener); err != nil && !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return nil
}
