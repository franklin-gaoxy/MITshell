package main

import "golang.org/x/sys/windows"

func confirm(body string) bool {
	text, err := windows.UTF16PtrFromString("允许 AI 保存以下更改吗？\n\n" + body)
	if err != nil {
		return false
	}
	caption, _ := windows.UTF16PtrFromString("MITshell · 会话和设置修改确认")
	r, err := windows.MessageBox(0, text, caption, windows.MB_YESNO|windows.MB_DEFBUTTON2|windows.MB_ICONWARNING|windows.MB_SETFOREGROUND)
	const idYes = 6 // Win32 IDYES
	return err == nil && r == idYes
}
