"""Local multi-view reconstruction for RAVEN. Run without arguments for file pickers."""
import argparse
import os
from pathlib import Path
import tempfile
import sys

os.environ.setdefault("OMP_NUM_THREADS", "4")
import av
import numpy as np
from PIL import Image, ImageOps
import pycolmap as pc

STILLS = {".jpg", ".jpeg", ".png", ".webp"}
MOVIES = {".mp4", ".mov", ".m4v", ".webm", ".mkv"}
MAX_FRAMES = 100
THREADS = min(os.cpu_count() or 2, 4)


def selections(source):
    """Use one explicitly selected input only. Never follow links or scan subdirectories."""
    if source.is_symlink():
        raise ValueError("Choose a local file or folder directly.")
    if source.is_dir():
        photos = sorted(p for p in source.iterdir() if p.suffix.lower() in STILLS
                        and not p.is_symlink() and p.is_file())
        if not 6 <= len(photos) <= MAX_FRAMES:
            raise ValueError("Select a folder with 6 to 100 overlapping photos from one walk.")
        for path in photos:
            with Image.open(path) as photo:
                if photo.width * photo.height > 60_000_000:
                    raise ValueError("Use source photographs under 60 megapixels.")
                yield ImageOps.exif_transpose(photo).convert("RGB")
        return
    if not source.is_file() or source.suffix.lower() not in MOVIES:
        raise ValueError("Choose a photo folder or a supported local video.")
    with av.open(str(source), options={"protocol_whitelist": "file"}) as clip:
        if not clip.streams.video:
            raise ValueError("No video track found.")
        stream = clip.streams.video[0]
        if stream.width * stream.height > 36_000_000:
            raise ValueError("Choose a video at up to 8K resolution.")
        duration = float(stream.duration * stream.time_base) if stream.duration else (clip.duration or 0) / av.time_base
        if not 0 < duration <= 600:
            raise ValueError("Choose a video up to ten minutes with a known duration.")
        spacing = max(.22, duration / MAX_FRAMES)
        baseline = None
        count = 0
        for frame in clip.decode(stream):
            if frame.time is None:
                continue
            if baseline is None:
                baseline = frame.time
            if frame.time - baseline + 1e-4 < spacing * count:
                continue
            picture = frame.to_image()
            turn = getattr(frame, "rotation", 0)
            if turn in (90, 180, 270, -90, -180, -270):
                picture = picture.rotate(turn, expand=True)
            yield picture
            count += 1
            if count >= MAX_FRAMES:
                break


def save_cloud(model, destination):
    # Reject isolated outliers and orient with the median camera up direction.
    points = [p for p in model.points3D.values() if p.track.length() >= 2 and p.error <= 3.0]
    if len(points) < 60:
        raise ValueError("Too few reliable 3D points. Try a slower pass with more overlap.")
    xyz = np.asarray([p.xyz for p in points], dtype=float)
    colors = np.asarray([p.color for p in points], dtype=np.uint8)
    xyz -= np.median(xyz, axis=0)
    distance = np.linalg.norm(xyz, axis=1)
    good = np.isfinite(distance) & (distance < max(np.median(distance) * 5, 1e-7))
    xyz, colors = xyz[good], colors[good]
    if len(xyz) < 50:
        raise ValueError("Low point coverage. Include walls with identifiable surface detail.")
    views = [im.cam_from_world().rotation.matrix() for im in model.images.values()]
    up = np.median([-r[1] for r in views], axis=0)
    if np.linalg.norm(up) > .3:
        up /= np.linalg.norm(up)
        right = np.cross(up, -views[0][2])
        if np.linalg.norm(right) > .01:
            right /= np.linalg.norm(right)
            xyz = xyz @ np.stack([right, up, np.cross(right, up)]).T
    vertex = np.empty(len(xyz), dtype=[("xyz", "<f4", (3,)), ("rgb", "u1", (3,))])
    vertex["xyz"], vertex["rgb"] = xyz, colors
    header = ("ply\nformat binary_little_endian 1.0\nelement vertex %d\n"
              "property float x\nproperty float y\nproperty float z\n"
              "property uchar red\nproperty uchar green\nproperty uchar blue\nend_header\n") % len(xyz)
    with destination.open("xb") as target:
        target.write(header.encode("ascii"))
        vertex.tofile(target)
    return len(xyz)


def reconstruct(source, dest):
    if dest.exists() or dest.suffix.lower() != ".ply" or not dest.parent.is_dir():
        raise ValueError("Choose an unused .ply filename in an existing folder.")
    pc.logging.minloglevel = pc.logging.WARNING
    with tempfile.TemporaryDirectory(prefix="raven-scan-") as temp:
        base = Path(temp)
        photos = base / "frames"
        photos.mkdir()
        (base / "models").mkdir()
        count, shape = 0, None
        print("Preparing views locally. The first reconstruction can take several minutes.", flush=True)
        for picture in selections(source):
            picture.thumbnail((1800, 1800))
            if shape is not None and shape != picture.size:
                raise ValueError("Use the same camera, zoom and orientation throughout the capture.")
            shape = picture.size
            # Only pixels are passed to the mapper. No GPS, dates, filenames or audio.
            count += 1
            picture.info.clear()
            picture.save(photos / ("%04d.jpg" % count), quality=95)
        if count < 6:
            raise ValueError("Use a longer video that shows the building from several positions.")
        db = base / "features.db"
        feature = pc.FeatureExtractionOptions()
        feature.num_threads = THREADS
        feature.sift.max_num_features = 5000
        feature.use_gpu = False
        print("Finding visual features in %d views..." % count, flush=True)
        pc.extract_features(db, photos, camera_mode=pc.CameraMode.SINGLE,
                            extraction_options=feature, device=pc.Device.cpu)
        match = pc.FeatureMatchingOptions()
        match.num_threads = THREADS
        match.use_gpu = False
        print("Matching overlapping views...", flush=True)
        if count <= 24:
            pc.match_exhaustive(db, matching_options=match, device=pc.Device.cpu)
        else:
            pairing = pc.SequentialPairingOptions()
            pairing.overlap = 6
            pairing.num_threads = THREADS
            pc.match_sequential(db, matching_options=match, pairing_options=pairing, device=pc.Device.cpu)
        options = pc.IncrementalPipelineOptions()
        options.min_model_size = 4
        options.num_threads = THREADS
        options.ba_use_gpu = False
        options.extract_colors = True
        print("Estimating camera positions and recovering 3D structure...", flush=True)
        maps = pc.incremental_mapping(db, photos, base / "models", options=options)
        if not maps:
            raise ValueError("No connected scan. Walk sideways between shots and keep most of the previous view visible.")
        model = max(maps.values(), key=lambda m: (m.num_reg_images(), m.num_points3D()))
        registered = model.num_reg_images()
        if registered < max(4, count // 4):
            raise ValueError("Not enough matching views. Keep the same zoom and overlap the next pass.")
        total = save_cloud(model, dest)
    return ("Used %d of %d views to recover %d colored points.\n"
            "Only the largest connected section is shown. Scale and orientation are estimated.\n"
            "Open Settings > 3D quality and scans > Open PLY in RAVEN.") % (registered, count, total)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", nargs="?", type=Path)
    parser.add_argument("destination", nargs="?", type=Path)
    args = parser.parse_args()
    gui = args.source is None and args.destination is None
    if gui:
        import tkinter as tk
        from tkinter import filedialog, messagebox
        window = tk.Tk()
        window.withdraw()
        video = messagebox.askyesnocancel("RAVEN 3D scan", "Scan one local video?\n\nChoose No for a folder of overlapping photos. Use a single home per scan. Keep the output private.")
        if video is None:
            return 0
        src = filedialog.askopenfilename(title="Choose a walkthrough", filetypes=[("Video", "*.mp4 *.mov *.m4v *.webm *.mkv")]) if video else filedialog.askdirectory(title="Choose a photo folder")
        if not src:
            return 0
        target = filedialog.asksaveasfilename(title="New private scan", defaultextension=".ply", initialfile="House-scan.ply")
        if not target:
            return 0
        args.source, args.destination = Path(src), Path(target)
    if not args.source or not args.destination:
        parser.error("Provide both a photo folder or movie and a new .ply output path.")
    try:
        summary = reconstruct(args.source, args.destination)
        print(summary)
        if gui:
            messagebox.showinfo("Scan ready", summary)
        return 0
    except Exception as exc:
        error = str(exc) if isinstance(exc, ValueError) else "Unable to process this capture. Check its format and available storage."
        print(error, file=sys.stderr)
        if gui:
            messagebox.showerror("Scan incomplete", error)
        return 1


if __name__ == "__main__":
    sys.exit(main())
