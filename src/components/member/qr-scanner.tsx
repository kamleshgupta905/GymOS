"use client";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";

/** Frames and selected images are decoded on the device; no upload. */
export function QrScanner({ onScan }: { onScan: (value: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const alive = useRef(false);
  const [active, setActive] = useState(false);
  const [error, setError] = useState("");
  const stop = () => {
    alive.current = false;
    if (timer.current) clearTimeout(timer.current);
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
  };
  useEffect(() => () => stop(), []);
  const decode = async (
    source: CanvasImageSource,
    width: number,
    height: number,
  ) => {
    const scale = Math.min(1, 900 / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return null;
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    const image = context.getImageData(0, 0, canvas.width, canvas.height);
    const { default: jsQR } = await import("jsqr");
    return jsQR(image.data, image.width, image.height)?.data ?? null;
  };
  const start = async () => {
    setError("");
    alive.current = true;
    try {
      const media = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } },
        audio: false,
      });
      if (!alive.current) {
        media.getTracks().forEach((track) => track.stop());
        return;
      }
      stream.current = media;
      setActive(true);
      // The video stays mounted so permission and rendering cannot race.
      if (!video.current) {
        stop();
        return;
      }
      video.current.srcObject = media;
      await video.current.play();
      const frame = async () => {
        if (!alive.current || !video.current) return;
        try {
          const v = video.current;
          if (v.readyState >= 2) {
            const value = await decode(v, v.videoWidth, v.videoHeight);
            if (!alive.current) return;
            if (value) {
              stop();
              setActive(false);
              onScan(value);
              return;
            }
          }
          if (alive.current)
            timer.current = setTimeout(() => {
              void frame();
            }, 180);
        } catch {
          stop();
          setActive(false);
          setError("Could not read the camera. Try selecting a QR image.");
        }
      };
      void frame();
    } catch {
      stop();
      setActive(false);
      setError(
        "Camera unavailable or permission denied. Allow camera access or select a QR image.",
      );
    }
  };
  return (
    <div className="space-y-3">
      <video
        ref={video}
        muted
        playsInline
        aria-label="QR camera preview"
        className={active ? "w-full rounded-lg border" : "hidden"}
      />
      <Button
        className="w-full"
        onClick={() => {
          if (active) {
            stop();
            setActive(false);
          } else void start();
        }}
      >
        {active ? "Stop camera" : "Scan gym QR"}
      </Button>
      <label className="block text-sm">
        Or select a QR image
        <input
          type="file"
          accept="image/*"
          className="mt-1 block w-full text-sm"
          onChange={async (event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (!file) return;
            stop();
            setActive(false);
            setError("");
            if (file.size > 8 * 1024 * 1024) {
              setError("Choose an image smaller than 8 MB.");
              return;
            }
            let bitmap: ImageBitmap | undefined;
            try {
              bitmap = await createImageBitmap(file);
              const value = await decode(bitmap, bitmap.width, bitmap.height);
              if (value) onScan(value);
              else setError("No QR code found. Choose a clear QR image.");
            } catch {
              setError("This image could not be read.");
            } finally {
              bitmap?.close();
            }
          }}
        />
      </label>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        Camera and images stay on your device.
      </p>
    </div>
  );
}
