// Package sshpolicy keeps GUI and automation host key negotiation consistent.
// Trust decisions and credentials remain separate.
package sshpolicy

import "golang.org/x/crypto/ssh"

func HostKeyAlgorithms() []string {
	algorithms := []string{ssh.KeyAlgoED25519}
	for _, algo := range ssh.SupportedAlgorithms().HostKeys {
		if algo != ssh.KeyAlgoED25519 {
			algorithms = append(algorithms, algo)
		}
	}
	return algorithms
}
