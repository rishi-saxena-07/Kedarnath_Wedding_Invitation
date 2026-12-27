import React from "react";
import InvitationFrame from "./InvitationFrame.jsx";

export default function InvitationPage() {
  const invitationUrl = `${import.meta.env.BASE_URL}wedding-kedarnath.vercel.app/index.html?v=20261220`;

  return (
    <main className="invitation">
      <InvitationFrame
        src={invitationUrl}
        title="Rishi and Rashika's wedding invitation"
      />
    </main>
  );
}
