import { NextRequest, NextResponse } from "next/server";
import { Types } from "mongoose";
import { dbConnect } from "@/lib/db";
import { User } from "@/models/User";
import { getSession, deleteSession } from "@/lib/auth/session";

export async function GET(_req: NextRequest) {
  try {
    const session = await getSession();
    if (!session) {
      return NextResponse.json(
        { success: false, error: "Not logged in." },
        { status: 401 }
      );
    }

    let role = session.role;
    let username = session.username;

    if (Types.ObjectId.isValid(session.userId)) {
      await dbConnect();
      const dbUser = await User.findById(session.userId)
        .select("active loginDisabled role username")
        .lean();

      if (!dbUser || !dbUser.active || dbUser.loginDisabled) {
        await deleteSession().catch(() => {});
        return NextResponse.json(
          {
            success: false,
            error:
              dbUser?.active && dbUser?.loginDisabled
                ? "Login access has been disabled for this account."
                : "Account is deactivated. Please log in again.",
          },
          { status: 401 }
        );
      }

      role = dbUser.role;
      username = dbUser.username || session.username;
    }

    return NextResponse.json({
      success: true,
      data: {
        userId: session.userId,
        username,
        role,
      },
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: "Failed to fetch session." },
      { status: 500 }
    );
  }
}
