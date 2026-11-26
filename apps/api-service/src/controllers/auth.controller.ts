import { Request, Response } from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { prisma } from "@pingchat/db";
import { registerSchema, loginSchema, AuthToken } from "@pingchat/shared";

const JWT_SECRET = process.env.JWT_SECRET || "default_jwt_secret";
const IS_PROD = process.env.NODE_ENV === "production";

function generateToken(payload: AuthToken): string {
  return jwt.sign(payload, JWT_SECRET, {
    expiresIn: "7d",
    issuer: "PingChat",
  });
}

export async function handleRegister(req: Request, res: Response) {
  try {
    const { username, email, password, displayName } = registerSchema.parse(req.body);

    const existingUser = await prisma.user.findFirst({
      where: {
        OR: [{ username }, { email }],
      },
    });

    if (existingUser) {
      const message = existingUser.username === username ? "Username already taken" : "Email already registered";
      return res.status(400).json({ success: false, message });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const user = await prisma.user.create({
      data: {
        username,
        email,
        displayName,
        password: passwordHash,
      },
    });

    const token = generateToken({
      _id: user.id,
      username: user.username,
      displayName: user.displayName,
      avatarUrl: user.avatarUrl,
      email: user.email,
    });

    return res
      .status(201)
      .cookie("jwt", token, {
        httpOnly: true,
        secure: IS_PROD,
        maxAge: 7 * 24 * 60 * 60 * 1000,
        sameSite: IS_PROD ? "none" : "lax",
      })
      .json({
        success: true,
        message: "Account created successfully",
      });
  } catch (err: any) {
    return res.status(400).json({
      success: false,
      message: err.message || "Registration failed",
    });
  }
}

export async function handleLogin(req: Request, res: Response) {
  try {
    const { username, password } = loginSchema.parse(req.body);

    const user = await prisma.user.findUnique({ where: { username } });
    if (!user) {
      return res.status(400).json({ success: false, message: "Invalid username or password" });
    }

    const isValid = await bcrypt.compare(password, user.password);
    if (!isValid) {
      return res.status(400).json({ success: false, message: "Invalid username or password" });
    }

    const token = generateToken({
      _id: user.id,
      username: user.username,
      displayName: user.displayName,
      avatarUrl: user.avatarUrl,
      email: user.email,
    });

    return res
      .cookie("jwt", token, {
        httpOnly: true,
        secure: IS_PROD,
        sameSite: IS_PROD ? "none" : "lax",
        maxAge: 7 * 24 * 60 * 60 * 1000,
      })
      .status(200)
      .json({
        success: true,
        message: "Login successful",
      });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err.message || "Login failed" });
  }
}

export async function handleLogout(req: Request, res: Response) {
  res.clearCookie("jwt", {
    httpOnly: true,
    secure: IS_PROD,
    sameSite: IS_PROD ? "none" : "lax",
  });
  return res.status(200).json({ success: true, message: "Logged out successfully" });
}

export async function checkAuth(req: Request, res: Response) {
  return res.status(200).json({
    success: true,
    authPayload: req.auth,
  });
}
