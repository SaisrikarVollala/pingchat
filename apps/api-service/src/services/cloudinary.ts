import { v2 as Cloudinary } from "cloudinary";

Cloudinary.config({
  cloud_name: process.env.Cloudinary_Cloud_Name || process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.Cloudinary_API_Key || process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.Cloudinary_API_Secret || process.env.CLOUDINARY_API_SECRET,
});

export const uploadToCloudinary = async (
  base64Image: string,
  folder = "pingchat/avatars"
): Promise<string> => {
  try {
    const result = await Cloudinary.uploader.upload(base64Image, {
      folder,
      resource_type: "image",
      transformation: [
        { width: 500, height: 500, crop: "limit" },
        { quality: "auto" },
        { fetch_format: "auto" },
      ],
    });
    return result.secure_url;
  } catch (error) {
    console.error("Cloudinary upload error:", error);
    throw new Error("Failed to upload image to Cloudinary");
  }
};

export const deleteFromCloudinary = async (imageUrl: string): Promise<void> => {
  try {
    const parts = imageUrl.split("/");
    const filename = parts[parts.length - 1].split(".")[0];
    const folder = parts.slice(-3, -1).join("/");
    const publicId = `${folder}/${filename}`;
    await Cloudinary.uploader.destroy(publicId);
  } catch (error) {
    console.error("Cloudinary delete error:", error);
  }
};
