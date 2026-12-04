import { convertFileSrc } from "@tauri-apps/api/core";
import type { Profile as ProfileData } from "../api";

export function Profile({ profile }: { profile: ProfileData }) {
  return (
    <div className="profile">
      <div className="avatar">
        {profile.avatar ? (
          <img src={convertFileSrc(profile.avatar)} alt="" />
        ) : (
          <span className="avatar-letter" aria-hidden>{profile.name.charAt(0).toUpperCase()}</span>
        )}
      </div>
      <div>
        <div className="profile-name">{profile.name}</div>
        <div className="profile-sub">
          <b>Çevrimiçi</b>
          {profile.source === "steam" && " · Steam"}
        </div>
      </div>
    </div>
  );
}
