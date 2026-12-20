import React from "react";

const invitationUrl = `${import.meta.env.BASE_URL}wedding-kedarnath.vercel.app/index.html?v=20261220`;

export default function App() {
  return (
    <main className="invitation">
      <iframe
        className="invitation__frame"
        src={invitationUrl}
        title="Rishi and Rashika's wedding invitation"
        allow="autoplay"
      />
    </main>
  );
}
