package transfer

import (
	"path/filepath"
	"strings"
	"testing"
)

func TestLocalPlaces(t *testing.T) {
	places, err := LocalPlaces()
	if err != nil {
		t.Fatal(err)
	}
	computer, drives := 0, 0
	for _, p := range places {
		if p.Kind == "computer" {
			if p.Path != "" {
				t.Fatal("此电脑不应作为文件路径")
			}
			computer++
			continue
		}
		if p.Name == "" || !filepath.IsAbs(p.Path) || strings.HasPrefix(p.Path, `\\`) {
			t.Fatal("本地入口路径无效")
		}
		if p.Kind == "drive" {
			if computer != 1 || filepath.Dir(p.Path) != p.Path || !strings.Contains(p.Name, filepath.VolumeName(p.Path)) {
				t.Fatal("驱动器应在此电脑下展示盘符")
			}
			drives++
		}
	}
	if computer != 1 || drives == 0 {
		t.Fatal("缺少此电脑或本机磁盘")
	}
}
