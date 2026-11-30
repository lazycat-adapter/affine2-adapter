// Render the shipped Go template using the same strict key lookup as lpk-autoreview.
package main

import (
	"os"
	"path/filepath"
	"text/template"
)

func main() {
	t := template.Must(template.New("manifest").Option("missingkey=error").ParseFiles(os.Args[1]))
	values := map[string]any{"S": map[string]string{"AppDomain": "affine2." + os.Args[2], "BoxDomain": os.Args[2]}}
	if err := t.ExecuteTemplate(os.Stdout, filepath.Base(os.Args[1]), values); err != nil {
		panic(err)
	}
}
