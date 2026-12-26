// Generate the two icon groups used by Wails and the Win32 window class
// when the Windows SDK resource compiler is not installed.
package main

import (
	"log"
	"os"

	"github.com/tc-hib/winres"
	"github.com/tc-hib/winres/version"
)

func check(err error) {
	if err != nil {
		log.Fatal(err)
	}
}

func main() {
	if len(os.Args) != 5 {
		log.Fatal("usage: iconhelper input.ico output.syso architecture version")
	}
	input, err := os.Open(os.Args[1])
	check(err)
	defer input.Close()
	icon, err := winres.LoadICO(input)
	check(err)
	var resources winres.ResourceSet
	var info version.Info
	check(info.Set(version.LangDefault, version.ProductName, "MITshell"))
	check(info.Set(version.LangDefault, version.FileDescription, "MITshell SSH Terminal"))
	info.SetProductVersion(os.Args[4])
	info.SetFileVersion(os.Args[4])
	resources.SetVersionInfo(info)
	for _, id := range []winres.ID{3, 32512} {
		check(resources.SetIcon(id, icon))
	}
	output, err := os.OpenFile(os.Args[2], os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	check(err)
	check(resources.WriteObject(output, winres.Arch(os.Args[3])))
	check(output.Close())
}
