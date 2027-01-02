package transfer

import (
	"fmt"
	"path/filepath"
	"strings"

	"golang.org/x/sys/windows"
)

// LocalPlace 只提供导航入口。目录读取和传输仍需要 LocalView 验证。
type LocalPlace struct {
	Name string `json:"name"`
	Path string `json:"path"`
	Kind string `json:"kind"`
}

// LocalPlaces 每次展开时读取系统位置，保留用户对桌面、下载等目录的重定向。
func LocalPlaces() ([]LocalPlace, error) {
	var places []LocalPlace
	addFolder := func(id *windows.KNOWNFOLDERID, name, kind string) {
		path, err := windows.KnownFolderPath(id, windows.KF_FLAG_DONT_VERIFY)
		if err == nil && filepath.IsAbs(path) && !strings.HasPrefix(path, `\\`) {
			places = append(places, LocalPlace{Name: name, Path: path, Kind: kind})
		}
	}
	addFolder(windows.FOLDERID_Desktop, "桌面", "desktop")
	places = append(places, LocalPlace{Name: "此电脑", Kind: "computer"})
	drives, err := windows.GetLogicalDrives()
	if err != nil {
		return nil, fmt.Errorf("读取本机驱动器失败：%w", err)
	}
	for i := 0; i < 26; i++ {
		if drives&(1<<i) == 0 {
			continue
		}
		root := fmt.Sprintf("%c:\\", 'A'+i)
		ptr, _ := windows.UTF16PtrFromString(root)
		var label string
		switch windows.GetDriveType(ptr) {
		case windows.DRIVE_FIXED, windows.DRIVE_RAMDISK:
			label = "本地磁盘"
			var buf [261]uint16
			if windows.GetVolumeInformation(ptr, &buf[0], uint32(len(buf)), nil, nil, nil, nil, 0) == nil && buf[0] != 0 {
				label = windows.UTF16ToString(buf[:])
			}
		case windows.DRIVE_REMOVABLE:
			label = "可移动磁盘"
		case windows.DRIVE_CDROM:
			label = "光驱"
		default:
			continue
		}
		places = append(places, LocalPlace{Name: label + " (" + root[:2] + ")", Path: root, Kind: "drive"})
	}
	addFolder(windows.FOLDERID_Downloads, "下载", "download")
	addFolder(windows.FOLDERID_Profile, "用户主目录", "folder")
	addFolder(windows.FOLDERID_Documents, "文档", "folder")
	addFolder(windows.FOLDERID_Pictures, "图片", "folder")
	addFolder(windows.FOLDERID_Music, "音乐", "folder")
	addFolder(windows.FOLDERID_Videos, "视频", "folder")
	return places, nil
}
