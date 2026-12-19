import React from "react";
import { useAuthStore } from "../store/useAuthStore";
import { User, Mail, LogOut } from "lucide-react";
import avatar from "../assets/images/avatar.png";
import ImagePattern from "../components/skeletons/ImagePattern";

const ProfilePage: React.FC = () => {
  const { authUser, logout } = useAuthStore();

  if (!authUser)
    return (
      <div className="flex items-center justify-center h-screen text-base-content/60">
        Loading profile...
      </div>
    );

  return (
    <div className="h-screen grid lg:grid-cols-2">
      {/* LEFT SIDE – PROFILE CARD */}
      <div className="p-6 sm:p-12 flex justify-center items-center">
        <div className="w-full max-w-lg bg-base-200 rounded-xl p-6 shadow-md space-y-6">
          {/* Header */}
          <div className="text-center">
            <h1 className="text-2xl font-semibold text-base-content">
              Profile
            </h1>
            <p className="mt-2 text-base-content/70">
              Your account details
            </p>
          </div>

          {/* Avatar */}
          <div className="flex flex-col items-center gap-3">
            <img
              src={authUser.avatar || avatar}
              alt="Profile"
              className="size-32 rounded-full object-cover border-4 border-base-300"
            />
          </div>

          {/* Username */}
          <div className="space-y-1.5">
            <div className="text-sm text-base-content/70 flex items-center gap-2">
              <User className="w-4 h-4" />
              Username
            </div>
            <div className="w-full h-[45px] px-4 flex items-center bg-base-100 rounded-lg border border-base-300 text-sm">
              {authUser.username}
            </div>
          </div>

          {/* Email */}
          <div className="space-y-1.5">
            <div className="text-sm text-base-content/70 flex items-center gap-2">
              <Mail className="w-4 h-4" />
              Email Address
            </div>
            <div className="w-full h-[45px] px-4 flex items-center bg-base-100 rounded-lg border border-base-300 text-sm">
              {authUser.email || "No Email"}
            </div>
          </div>

          {/* Logout Button */}
          <div className="pt-4">
            <button
              onClick={logout}
              className="btn btn-outline btn-error w-full flex items-center gap-2"
            >
              <LogOut className="w-5 h-5" /> Logout
            </button>
          </div>
        </div>
      </div>

      {/* RIGHT SIDE – IMAGE PATTERN */}
      <ImagePattern
        title="Your Profile"
        subtitle="View your account information and manage your session."
      />
    </div>
  );
};

export default ProfilePage;
