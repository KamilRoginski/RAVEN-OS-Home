# Build a local 3D scan

This optional companion runs on your computer. It creates a colored point cloud for the RAVEN scan viewer. It does not construct an exact mesh, assign devices, calculate dimensions or replace a home. Keep the PLY file private. The conversion reads local media and needs no online service.

## Capture

Choose one home. Take 12 to 40 overlapping landscape photos while moving between viewpoints, or record a steady sideways walk in daylight. Keep most of each view visible in the next frame and use one camera at a fixed zoom. Include nearby corners and surface details. Avoid people, private windows and vehicle plates. Use an area where you can walk safely. Rotating in place gives poor depth.

Place only the intended stills in a new folder. Use JPG, PNG or WebP. Name larger sequences in capture order. For video use a local MP4, MOV, M4V, WebM or MKV of up to ten minutes. The utility takes at most 100 views. Original media is left unchanged. Temporary pixel copies and the matching database are removed after the process returns normally. If the process crashes, temporary files might remain.

## Install once

Use 64-bit Python 3.12 with Tk and a supported wheel for each dependency. Run from the repository root in Windows PowerShell.

```powershell
py -3.12 -m venv private\scan-venv
.\private\scan-venv\Scripts\python.exe -m pip install --only-binary=:all: -r tools\scan-requirements.txt
```

On macOS or Linux use a Python 3.12 virtual environment and the same requirements file. Installation downloads packages. The reconstruction itself runs on CPU.

## Open in RAVEN

1. On Windows double-click `tools/Scan-Home.cmd`. Select the video or folder and choose a new .ply file outside your source checkout. The command-line alternative is `python tools/scan_home.py path/to/photos new-scan.ply` in your activated environment.
2. Wait for the number of registered views and recovered points. Only the largest connected section is exported. If the count is low, capture additional views between matching sections.
3. In either RAVEN edition choose **Settings → 3D quality and scans → Open PLY**. Drag to orbit. Keep your original file to reopen it later.

A sparse scan shows which parts of the house matched. For a photographic view use the photo editor or import an existing compatible Gaussian PLY. Repetitive walls, foliage and reflective surfaces can produce gaps.
