import { Request, Response } from "express";
import { prisma } from "@pingchat/db";
import { uploadToCloudinary, deleteFromCloudinary } from "../services/cloudinary";

export async function updateProfile(req: Request, res: Response) {
  try {
    const userId = req.auth._id;
    const { displayName, avatar } = req.body;

    const updateData: Record<string, string> = {};

    if (displayName) updateData.displayName = displayName;

    if (avatar) {
      const currentUser = await prisma.user.findUnique({
        where: { id: userId },
        select: { avatarUrl: true },
      });

      const newAvatarUrl = await uploadToCloudinary(avatar, "pingchat/avatars");
      updateData.avatarUrl = newAvatarUrl;

      if (currentUser?.avatarUrl?.includes("cloudinary.com")) {
        await deleteFromCloudinary(currentUser.avatarUrl);
      }
    }

    const updatedUser = await prisma.user.update({
      where: { id: userId },
      data: updateData,
      select: {
        id: true,
        username: true,
        displayName: true,
        avatarUrl: true,
        email: true,
      },
    });

    return res.json({
      success: true,
      message: "Profile updated successfully",
      user: {
        _id: updatedUser.id,
        username: updatedUser.username,
        displayName: updatedUser.displayName,
        avatarUrl: updatedUser.avatarUrl,
        email: updatedUser.email,
      },
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, error: error.message });
  }
}
