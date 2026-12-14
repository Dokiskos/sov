/** A new message from a friend, at the bottom right of the screen (see friends.rs `notify_message`). */
export function MsgToast({ who, text }: { who: string; text: string }) {
  return (
    <div className="clip-toast msg-toast" role="status">
      <span className="msg-toast-av" aria-hidden>{who[0]?.toUpperCase() ?? "?"}</span>
      <div>
        <p className="clip-toast-title">{who}</p>
        <p className="clip-toast-name">{text}</p>
      </div>
    </div>
  );
}
