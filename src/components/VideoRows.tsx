import React from 'react';
import { thumbnailUrl, type SongVideo } from '../lib/youtube';

interface VideoRowsProps {
  videos: SongVideo[];
  currentId?: string;
  busy?: boolean;
  onPick: (video: SongVideo) => void;
}

/** YouTube results: tap one and it plays */
export const VideoRows: React.FC<VideoRowsProps> = ({ videos, currentId, busy, onPick }) => (
  <div className="rows rows-video" aria-busy={busy}>
    {videos.map((video) => (
      <button
        key={video.id}
        type="button"
        className="row"
        aria-current={video.id === currentId || undefined}
        onClick={() => onPick(video)}
      >
        <img src={thumbnailUrl(video.id)} alt="" loading="lazy" />
        <span className="row-text">
          <b>{video.title}</b>
          <small>{video.channel}</small>
        </span>
      </button>
    ))}
  </div>
);
