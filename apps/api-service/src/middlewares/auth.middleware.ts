import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { prisma } from "@pingchat/db";
import { AuthToken } from "@pingchat/shared";

declare global {
  namespace Express {
    interface Request {
      auth: AuthToken;
    }
  }
}

const JWT_SECRET = process.env.JWT_SECRET || "default_jwt_secret";

export const authenticateToken = async (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  try {
    const token = req.cookies?.jwt;

    if (!token) {
      return res.status(401).json({
        success: false,
        message: "Unauthorized: No token provided",
      });
    }

    const decoded = jwt.verify(token, JWT_SECRET) as AuthToken;

    const user = await prisma.user.findUnique({
      where: { id: decoded._id },
      select: { id: true },
    });

    if (!user) {
      return res.status(401).json({
        success: false,
        message: "Unauthorized: User not found",
      });
    }

    req.auth = decoded;
    next();
  } catch (error) {
    return res.status(401).json({
      success: false,
      message: "Unauthorized: Invalid or expired token",
    });
  }
};
