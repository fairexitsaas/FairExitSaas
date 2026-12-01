"use client";

import React, { useRef, useState } from "react";

export interface SiteVideoPlayerProps {
  src: string;
  poster?: string;
  title: string;
  label?: string;
  playButtonSize?: "sm" | "md";
  roundedClassName?: string;
  className?: string;
}

/**
 * Click-to-play responsive 16:9 HTML5 video player with autoplay disabled,
 * lazy loading (`preload="none"`), and standard native controls.
 */
export default function SiteVideoPlayer({
  src,
  poster,
  title,
  label,
  playButtonSize = "md",
  roundedClassName = "rounded-[14px]",
  className = "",
}: SiteVideoPlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [hasStarted, setHasStarted] = useState(false);
  const [hasError, setHasError] = useState(false);

  const handleStartPlay = () => {
    setHasError(false);
    setHasStarted(true);
    const el = videoRef.current;
    if (!el) return;
    const playPromise = el.play();
    if (playPromise && typeof playPromise.catch === "function") {
      playPromise.catch(() => {
        setHasError(true);
      });
    }
  };

  const circleSizeClasses =
    playButtonSize === "sm"
      ? "w-14 h-14"
      : "w-16 h-16 sm:w-[76px] sm:h-[76px]";
  const iconSizeClasses =
    playButtonSize === "sm"
      ? "w-6 h-6"
      : "w-7 h-7 sm:w-8 sm:h-8";

  return (
    <div
      className={`relative w-full aspect-video bg-[#062c55] overflow-hidden ${roundedClassName} ${className}`}
    >
      <video
        ref={videoRef}
        src={src}
        poster={poster}
        controls
        preload="none"
        playsInline
        suppressHydrationWarning
        aria-label={title}
        onPlay={() => setHasStarted(true)}
        onError={() => setHasError(true)}
        className="w-full h-full object-contain bg-[#062c55]"
      >
        Your browser does not support embedded video playback.
      </video>

      {!hasStarted && (
        <button
          type="button"
          onClick={handleStartPlay}
          aria-label={`Play ${title}`}
          className={`absolute inset-0 z-10 w-full h-full flex flex-col items-center justify-center gap-3 ${
            poster
              ? "bg-black/15"
              : "bg-gradient-to-br from-[#0e3560] to-[#06264a]"
          } cursor-pointer group focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0eb28d] focus-visible:ring-inset`}
        >
          <span
            className={`${circleSizeClasses} rounded-full bg-white/20 border-2 border-white/45 flex items-center justify-center text-white shadow-[0_10px_30px_rgba(0,0,0,0.35)] transition-all duration-200 group-hover:scale-105 group-hover:bg-white/30 group-hover:border-white`}
          >
            <svg
              className={`${iconSizeClasses} fill-white translate-x-0.5`}
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path d="M8 5v14l11-7z" />
            </svg>
          </span>
          {label && (
            <span className="text-white font-sans font-[700] text-[14px] sm:text-[15px] tracking-[0.2px] drop-shadow-md px-4 text-center">
              {label}
            </span>
          )}
        </button>
      )}

      {hasError && (
        <div
          role="status"
          className="pointer-events-none absolute top-3 inset-x-3 z-20 flex justify-center"
        >
          <span className="px-3 py-1 rounded-full bg-[#062c55]/90 border border-white/20 text-[12px] text-[#cfe0f0] font-medium">
            Video unavailable until asset is added to public/videos/
          </span>
        </div>
      )}
    </div>
  );
}
