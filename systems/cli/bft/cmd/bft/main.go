package main

import (
	"os"

	"github.com/AFK-local/tilde/systems/cli/bft/internal/commands"
)

func main() {
	os.Exit(commands.Run(os.Args[1:], os.Stdout, os.Stderr, os.Getenv))
}
