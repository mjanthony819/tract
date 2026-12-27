#!/usr/bin/env python3
"""Build the narrated demo: one still per scene, each with its own narration segment.

Usage: python3 build_video.py narration.wav shots.json out.mp4 boundaries.json
"""
import json, os, subprocess, sys, tempfile
import make_video as mv

wav, shots_path, out = sys.argv[1], sys.argv[2], sys.argv[3]
bounds = json.load(open(sys.argv[4]))
shots = json.load(open(shots_path))
assert len(bounds) == len(shots) + 1, f"{len(bounds)} boundaries for {len(shots)} shots"
tmp = tempfile.mkdtemp(prefix="tractvid-")
parts = []
for i, shot in enumerate(shots):
    a, b = bounds[i], bounds[i + 1]
    seg = os.path.join(tmp, f"seg{i:02d}.wav")
    subprocess.run(["ffmpeg", "-y", "-ss", f"{a}", "-to", f"{b}", "-i", wav, "-ar", "44100", "-ac", "1", seg],
                   check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    still = os.path.join(tmp, f"still{i:02d}.png")
    mv.frame(shot).save(still)
    pad = 1.6 if i == len(shots) - 1 else 0.45
    dur = (b - a) + pad
    part = os.path.join(tmp, f"part{i:02d}.mp4")
    subprocess.run(["ffmpeg", "-y", "-loop", "1", "-i", still, "-i", seg,
                    "-c:v", "libx264", "-tune", "stillimage", "-crf", "20", "-pix_fmt", "yuv420p",
                    "-r", "30", "-c:a", "aac", "-b:a", "128k", "-ar", "44100",
                    "-af", "apad", "-t", f"{dur:.3f}", "-shortest", part],
                   check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    parts.append(part)
    print(f"scene {i:02d} {b-a:6.2f}s -> {dur:6.2f}s")
lst = os.path.join(tmp, "list.txt")
with open(lst, "w") as f:
    for p in parts:
        f.write(f"file '{p}'\n")
subprocess.run(["ffmpeg", "-y", "-f", "concat", "-safe", "0", "-i", lst,
                "-c:v", "libx264", "-crf", "20", "-pix_fmt", "yuv420p",
                "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", out],
               check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
print("wrote", out)
