import React from "react";

export default function InvitationFrame({ src, title }) {
  return (
    <iframe
      className="invitation__frame"
      src={src}
      title={title}
      allow="autoplay"
    />
  );
}
