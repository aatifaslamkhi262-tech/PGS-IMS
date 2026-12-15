import { NextRequest, NextResponse } from "next/server";
import { dbConnect } from "@/lib/db";
import { User } from "@/models/User";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { verifyRole } from "@/lib/auth/rbac";

export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await dbConnect();
    const auth = await verifyRole(["Admin", "Warehouse"]);
    if (!auth.authorized) {
      return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
    }

    const { id } = await params;
    const userToUpdate = await User.findById(id);
    if (!userToUpdate) {
      return NextResponse.json({ success: false, error: "User not found." }, { status: 404 });
    }

    const body = await req.json();
    const { name, role, assignedLocation, active, loginDisabled, newPassword } = body;

    if (name !== undefined) userToUpdate.name = name.trim();
    if (role !== undefined) userToUpdate.role = role;
    if (assignedLocation !== undefined) userToUpdate.assignedLocation = assignedLocation || undefined;
    if (active !== undefined) userToUpdate.active = active;
    if (loginDisabled !== undefined) userToUpdate.loginDisabled = Boolean(loginDisabled);

    if (userToUpdate.active && !userToUpdate.loginDisabled) {
      userToUpdate.deactivationReason = "";
      userToUpdate.deactivatedAt = null;
      userToUpdate.deactivatedBy = "";
    }

    if (newPassword && newPassword.trim()) {
      userToUpdate.passwordHash = hashPassword(newPassword.trim());
    }

    await userToUpdate.save();

    const updated = await User.findById(userToUpdate._id)
      .select("-passwordHash")
      .populate("assignedLocation", "name code type");

    return NextResponse.json({ success: true, data: updated });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || "Failed to update user." },
      { status: 500 }
    );
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await dbConnect();
    const auth = await verifyRole(["Admin", "Warehouse"]);
    if (!auth.authorized) {
      return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
    }

    const { id } = await params;
    const user = await User.findById(id);
    if (!user) {
      return NextResponse.json({ success: false, error: "User not found." }, { status: 404 });
    }

    const body = await req.json().catch(() => ({}));
    const action = typeof body.action === "string" ? body.action.trim().toUpperCase() : "";
    const reason = typeof body.reason === "string" ? body.reason.trim() : "";
    const targetPassword = typeof body.password === "string" ? body.password : "";

    if (!["BLOCK_LOGIN", "FULL_DEACTIVATE", "ACTIVATE"].includes(action)) {
      return NextResponse.json(
        { success: false, error: "Invalid action. Use BLOCK_LOGIN, FULL_DEACTIVATE, or ACTIVATE." },
        { status: 400 }
      );
    }

    if (action !== "ACTIVATE" && auth.user?.userId === user._id.toString()) {
      return NextResponse.json(
        { success: false, error: "You cannot deactivate or block your own account." },
        { status: 400 }
      );
    }

    if ((action === "BLOCK_LOGIN" || action === "FULL_DEACTIVATE") && !reason) {
      return NextResponse.json(
        { success: false, error: "Reason is required." },
        { status: 400 }
      );
    }

    if (action !== "ACTIVATE" && !targetPassword) {
      return NextResponse.json(
        { success: false, error: "Staff password is required." },
        { status: 400 }
      );
    }

    if (action !== "ACTIVATE" && !verifyPassword(targetPassword, user.passwordHash)) {
      return NextResponse.json(
        { success: false, error: "Incorrect staff username." },
        { status: 401 }
      );
    }

    if (action === "BLOCK_LOGIN") {
      user.active = true;
      user.loginDisabled = true;
      user.deactivationReason = reason;
      user.deactivatedAt = new Date();
      user.deactivatedBy = auth.user?.username || "";
    } else if (action === "FULL_DEACTIVATE") {
      user.active = false;
      user.loginDisabled = true;
      user.deactivationReason = reason;
      user.deactivatedAt = new Date();
      user.deactivatedBy = auth.user?.username || "";
    } else {
      user.active = true;
      user.loginDisabled = false;
      user.deactivationReason = "";
      user.deactivatedAt = null;
      user.deactivatedBy = "";
    }

    await user.save();

    const updated = await User.findById(user._id)
      .select("-passwordHash")
      .populate("assignedLocation", "name code type");

    const statusMessage =
      action === "BLOCK_LOGIN"
        ? "Login blocked. User remains active for Billing, Sales & HR."
        : action === "FULL_DEACTIVATE"
        ? "User fully deactivated."
        : "User account activated.";

    return NextResponse.json({
      success: true,
      message: statusMessage,
      data: updated,
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || "Failed to update user status." },
      { status: 500 }
    );
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await dbConnect();
    const auth = await verifyRole(["Admin", "Warehouse"]);
    if (!auth.authorized) {
      return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
    }

    const { id } = await params;
    const user = await User.findById(id);
    if (!user) {
      return NextResponse.json({ success: false, error: "User not found." }, { status: 404 });
    }

    if (user.active && auth.user?.userId === user._id.toString()) {
      return NextResponse.json(
        { success: false, error: "You cannot deactivate your own account." },
        { status: 400 }
      );
    }

    user.active = !user.active;
    if (user.active) {
      user.loginDisabled = false;
      user.deactivationReason = "";
      user.deactivatedAt = null;
      user.deactivatedBy = "";
    } else {
      user.loginDisabled = true;
      user.deactivatedAt = new Date();
      user.deactivatedBy = auth.user?.username || "";
    }
    await user.save();

    return NextResponse.json({
      success: true,
      message: `User status set to ${user.active ? "Active" : "Inactive"}.`,
      data: { active: user.active, loginDisabled: user.loginDisabled },
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || "Failed to modify user status." },
      { status: 500 }
    );
  }
}
