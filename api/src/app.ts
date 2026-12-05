import { randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import type { NextFunction, Request, Response } from "express";
import express from "express";
import multer from "multer";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { createHmac, timingSafeEqual } from "node:crypto";
import cors from "cors";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
import swaggerUi from "swagger-ui-express";
import { z } from "zod";
import { hashPassword, hashRefreshToken, issueAccessToken, newRefreshToken, verifyAccessToken, verifyPassword } from "./crypto.js";
import { AppError } from "./errors.js";
import { PostgresStore } from "./postgres-store.js";
import { openApiSpec } from "./openapi.js";
import type { Role, Store, TaskStatus } from "./types.js";

interface AuthenticatedRequest extends Request {
  authUser?: { id: string; email: string };
  membershipRole?: Role;
}

const uuid = z.string().uuid();
const registerSchema = z.object({
  email: z.string().trim().email().max(254).transform((value) => value.toLowerCase()),
  password: z.string().min(12).max(128).regex(/[a-z]/).regex(/[A-Z]/).regex(/[0-9]/),
  displayName: z.string().trim().min(1).max(100),
  organizationName: z.string().trim().min(1).max(120),
});
const loginSchema = z.object({
  email: z.string().trim().email().max(254).transform((value) => value.toLowerCase()),
  password: z.string().min(1).max(128),
});
const projectSchema = z.object({
  name: z.string().trim().min(1).max(160),
  description: z.string().max(5000).nullable().optional(),
  teamId: uuid.nullable().optional(),
});
const teamSchema = z.object({
  name: z.string().trim().min(1).max(100),
  memberIds: z.array(uuid).max(50).default([]),
});
const milestoneSchema = z.object({
  name: z.string().trim().min(1).max(160),
  dueAt: z.string().datetime({ offset: true }).nullable().optional(),
});
const taskSchema = z.object({
  title: z.string().trim().min(1).max(240),
  description: z.string().max(10000).nullable().optional(),
  status: z.enum(["open", "in_progress", "completed", "cancelled"]).default("open"),
  assigneeId: uuid.nullable().optional(),
  milestoneId: uuid.nullable().optional(),
  dueAt: z.string().datetime({ offset: true }).nullable().optional(),
});
const subtaskSchema = taskSchema.omit({ milestoneId: true }).strict();
const taskUpdateSchema = z.object({
  expectedVersion: z.number().int().positive(),
  title: z.string().trim().min(1).max(240).optional(),
  description: z.string().max(10000).nullable().optional(),
  status: z.enum(["open", "in_progress", "completed", "cancelled"]).optional(),
  assigneeId: uuid.nullable().optional(),
  dueAt: z.string().datetime({ offset: true }).nullable().optional(),
}).refine((value) => Object.keys(value).some((key) => key !== "expectedVersion"), "At least one task field must be provided");
const commentSchema = z.object({ body: z.string().trim().min(1).max(10000) });
const invitationSchema = z.object({
  email: z.string().trim().email().max(254).transform((value) => value.toLowerCase()),
  role: z.enum(["project_manager", "team_member", "auditor"]),
});
const acceptInvitationSchema = z.object({ token: z.string().min(32).max(128) });
const workflowRuleSchema = z.object({
  name: z.string().trim().min(1).max(160),
  triggerStatus: z.enum(["open", "in_progress", "completed", "cancelled"]),
  actionAssigneeId: uuid.nullable().optional(),
  actionStatus: z.enum(["open", "in_progress", "completed", "cancelled"]).nullable().optional(),
}).refine((value) => value.actionAssigneeId != null || value.actionStatus != null, "A workflow action is required");
const paginationSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).max(100000).default(0),
});

function parseOrThrow<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new AppError(400, "VALIDATION_ERROR", result.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; "));
  }
  return result.data;
}

function pathParam(req: Request, name: string): string {
  return parseOrThrow(uuid, req.params[name]);
}

function refreshCookie(token: string | null, production: boolean): string {
  const secure = production ? "; Secure" : "";
  const base = `refresh_token=${token ?? ""}; Path=/api/v1/auth; HttpOnly; SameSite=Strict${secure}`;
  return token ? `${base}; Max-Age=604800` : `${base}; Max-Age=0`;
}

function readCookie(request: Request, key: string): string | null {
  const header = request.header("cookie") ?? "";
  for (const part of header.split(";")) {
    const [name, ...value] = part.trim().split("=");
    if (name === key) return decodeURIComponent(value.join("="));
  }
  return null;
}

function validateCookieRequestOrigin(req: Request): void {
  if (process.env.NODE_ENV !== "production") return;
  const expectedOrigin = process.env.APP_ORIGIN;
  if (!expectedOrigin || req.header("origin") !== expectedOrigin) {
    throw new AppError(403, "CSRF_REJECTED", "Cookie request origin is not allowed");
  }
}

function asyncRoute(handler: (req: AuthenticatedRequest, res: Response) => Promise<unknown>) {
  return (req: Request, res: Response, next: NextFunction) => {
    void handler(req as AuthenticatedRequest, res).catch(next);
  };
}

export function createApp(store: Store = new PostgresStore()) {
  const app = express();
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024, files: 1 },
  });
  const production = process.env.NODE_ENV === "production";
  app.disable("x-powered-by");
  app.use(helmet());
  const allowedOrigin = process.env.APP_ORIGIN ?? "http://localhost:3000";
  app.use(cors({
    origin: (origin, callback) => {
      if (!origin || origin === allowedOrigin) {
        callback(null, true);
        return;
      }
      callback(new AppError(403, "ORIGIN_REJECTED", "Request origin is not allowed"));
    },
    credentials: true,
    methods: ["GET", "POST", "PATCH", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "X-Request-ID"],
    exposedHeaders: ["X-Request-ID"],
  }));
  app.post(
    "/api/v1/webhooks/:provider",
    express.raw({ type: "application/json", limit: "1mb" }),
    asyncRoute(async (req, res) => {
      const rawProvider = Array.isArray(req.params.provider) ? req.params.provider[0] : req.params.provider;
      const provider = (rawProvider ?? "unknown").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 50);
      const secret = process.env[`${provider.toUpperCase()}_WEBHOOK_SECRET`] ?? process.env.WEBHOOK_SECRET;
      if (!secret) throw new AppError(503, "WEBHOOK_NOT_CONFIGURED", "Webhook verification is not configured");
      const signature = req.header("x-webhook-signature") ?? req.header("x-signature") ?? "";
      const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from("");
      const digest = `sha256=${createHmac("sha256", secret).update(rawBody).digest("hex")}`;
      const supplied = Buffer.from(signature);
      const expected = Buffer.from(digest);
      if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
        throw new AppError(401, "WEBHOOK_SIGNATURE_INVALID", "Webhook signature is invalid");
      }
      const payload = JSON.parse(rawBody.toString("utf8")) as Record<string, unknown>;
      const eventId = String(payload.id ?? payload.event_id ?? req.header("x-webhook-event-id") ?? "");
      if (!eventId) throw new AppError(400, "VALIDATION_ERROR", "Webhook event id is required");
      const eventType = String(payload.type ?? payload.event_type ?? "unknown");
      const recorded = await store.recordWebhookEvent({
        provider,
        providerEventId: eventId,
        eventType,
        payload,
      });
      res.status(recorded.duplicate ? 200 : 202).json({ data: recorded });
    }),
  );
  app.use(express.json({ limit: "100kb", strict: true }));
  app.use((req, res, next) => {
    const requested = req.header("x-request-id");
    const id = requested && /^[A-Za-z0-9._-]{1,80}$/.test(requested) ? requested : randomUUID();
    res.setHeader("X-Request-ID", id);
    res.locals.requestId = id;
    next();
  });
  app.get("/healthz", (_req, res) => res.json({ status: "ok" }));
  app.get("/openapi.json", (_req, res) => res.json(openApiSpec));
  app.use("/docs", swaggerUi.serve, swaggerUi.setup(openApiSpec));
  app.get("/readyz", (_req, res) => {
    if (process.env.WORKSPHERE_DEMO_MODE === "true" && process.env.NODE_ENV !== "production") {
      return res.json({ status: "ready", storage: "memory_demo" });
    }
    if (!process.env.DATABASE_URL) return res.status(503).json({ error: { code: "NOT_CONFIGURED", message: "Database is not configured" } });
    void store.ready().then((ready) => {
      if (!ready) {
        res.status(503).json({ error: { code: "DEPENDENCY_UNAVAILABLE", message: "Database is not ready" } });
        return;
      }
      res.json({ status: "ready" });
    }).catch(() => res.status(503).json({ error: { code: "DEPENDENCY_UNAVAILABLE", message: "Database is not ready" } }));
    return undefined;
  });

  const authRateLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false });
  const authRouter = express.Router();
  authRouter.use(authRateLimit);
  authRouter.post("/register", asyncRoute(async (req, res) => {
    const input = parseOrThrow(registerSchema, req.body);
    if (!(await store.ready())) {
      throw new AppError(503, "DEPENDENCY_UNAVAILABLE", "Database is not ready. Start PostgreSQL or enable WORKSPHERE_DEMO_MODE for temporary local data.");
    }
    const slugBase = input.organizationName.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "organization";
    const result = await store.register({
      email: input.email,
      passwordHash: await hashPassword(input.password),
      displayName: input.displayName,
      organizationName: input.organizationName,
      slug: `${slugBase}-${randomUUID().slice(0, 8)}`,
    });
    const accessToken = await issueAccessToken(result.user);
    const refreshToken = newRefreshToken();
    await store.createSession(result.user.id, hashRefreshToken(refreshToken), new Date(Date.now() + 7 * 86400000).toISOString());
    res.setHeader("Set-Cookie", refreshCookie(refreshToken, production));
    res.status(201).json({ data: { user: result.user, organizationId: result.organizationId, accessToken } });
  }));
  authRouter.post("/login", asyncRoute(async (req, res) => {
    const input = parseOrThrow(loginSchema, req.body);
    if (!(await store.ready())) {
      throw new AppError(503, "DEPENDENCY_UNAVAILABLE", "Database is not ready. Start PostgreSQL or enable WORKSPHERE_DEMO_MODE for temporary local data.");
    }
    const user = await store.findUserByEmail(input.email);
    const passwordMatches = user ? await verifyPassword(input.password, user.passwordHash) : await bcrypt.compare(input.password, "$2a$12$C6UzMDM.H6dfI/f/IKcEe.2nH0wE1NNxZ5M9pW5i3H8y8x0wqM8G2");
    if (!user || !passwordMatches) throw new AppError(401, "INVALID_CREDENTIALS", "Email or password is incorrect");
    const accessToken = await issueAccessToken(user);
    const refreshToken = newRefreshToken();
    await store.createSession(user.id, hashRefreshToken(refreshToken), new Date(Date.now() + 7 * 86400000).toISOString());
    res.setHeader("Set-Cookie", refreshCookie(refreshToken, production));
    res.json({ data: { user: { id: user.id, email: user.email }, accessToken } });
  }));
  authRouter.post("/refresh", asyncRoute(async (req, res) => {
    validateCookieRequestOrigin(req);
    const currentToken = readCookie(req, "refresh_token");
    if (!currentToken) {
      res.setHeader("Set-Cookie", refreshCookie(null, production));
      res.status(204).end();
      return;
    }
    if (!(await store.ready())) {
      throw new AppError(503, "DEPENDENCY_UNAVAILABLE", "Session storage is not ready.");
    }
    const nextToken = newRefreshToken();
    const userId = await store.rotateSession(
      hashRefreshToken(currentToken),
      hashRefreshToken(nextToken),
      new Date(Date.now() + 7 * 86400000).toISOString(),
    );
    if (!userId) {
      res.setHeader("Set-Cookie", refreshCookie(null, production));
      throw new AppError(401, "INVALID_SESSION", "Refresh session is expired, revoked, or already used");
    }
    const user = await store.findUserById(userId);
    if (!user) throw new AppError(401, "INVALID_SESSION", "Refresh session is no longer valid");
    const accessToken = await issueAccessToken(user);
    res.setHeader("Set-Cookie", refreshCookie(nextToken, production));
    res.json({ data: { user: { id: user.id, email: user.email }, accessToken } });
  }));
  authRouter.post("/logout", asyncRoute(async (req, res) => {
    validateCookieRequestOrigin(req);
    const currentToken = readCookie(req, "refresh_token");
    if (currentToken) await store.revokeSession(hashRefreshToken(currentToken));
    res.setHeader("Set-Cookie", refreshCookie(null, production));
    res.status(204).end();
  }));
  app.use("/api/v1/auth", authRouter);

  const authenticate = (req: Request, _res: Response, next: NextFunction) => {
    const header = req.header("authorization") ?? "";
    if (!header.startsWith("Bearer ")) {
      next(new AppError(401, "UNAUTHENTICATED", "A valid access token is required"));
      return;
    }
    void verifyAccessToken(header.slice(7)).then((user) => {
      (req as AuthenticatedRequest).authUser = user;
      next();
    }).catch(() => next(new AppError(401, "UNAUTHENTICATED", "A valid access token is required")));
  };
  const requireMembership = (req: Request, _res: Response, next: NextFunction) => {
    const userReq = req as AuthenticatedRequest;
    if (!userReq.authUser) {
      next(new AppError(401, "UNAUTHENTICATED", "A valid access token is required"));
      return;
    }
    let organizationId: string;
    try {
      organizationId = pathParam(req, "organizationId");
    } catch (error) {
      next(error);
      return;
    }
    void store.membership(organizationId, userReq.authUser.id).then((membership) => {
      if (!membership) {
        next(new AppError(404, "NOT_FOUND", "Organization not found"));
        return;
      }
      userReq.membershipRole = membership.role;
      next();
    }).catch(next);
  };
  const allowRoles = (...roles: Role[]) => (req: Request, _res: Response, next: NextFunction) => {
    const userReq = req as AuthenticatedRequest;
    if (!userReq.membershipRole || !roles.includes(userReq.membershipRole)) {
      next(new AppError(403, "FORBIDDEN", "Your organization role cannot perform this action"));
      return;
    }
    next();
  };

  const api = express.Router();
  api.use(authenticate);
  api.get("/organizations", asyncRoute(async (req, res) => {
    const organizations = await store.listOrganizations(req.authUser!.id);
    res.json({ data: organizations });
  }));
  api.get("/organizations/:organizationId/members", requireMembership, asyncRoute(async (req, res) => {
    const members = await store.listMembers(pathParam(req, "organizationId"));
    res.json({ data: members });
  }));
  api.post("/organizations/:organizationId/invitations", requireMembership, allowRoles("owner", "project_manager"), asyncRoute(async (req, res) => {
    const input = parseOrThrow(invitationSchema, req.body);
    if (req.membershipRole === "project_manager" && input.role !== "team_member") {
      throw new AppError(403, "FORBIDDEN", "Project managers may invite team members only");
    }
    const token = newRefreshToken();
    const invitation = await store.createInvitation({
      organizationId: pathParam(req, "organizationId"),
      invitedBy: req.authUser!.id,
      email: input.email,
      role: input.role,
      tokenHash: hashRefreshToken(token),
      expiresAt: new Date(Date.now() + 7 * 86400000).toISOString(),
    });
    res.status(201).json({
      data: { ...invitation, email: input.email, role: input.role, token },
      warning: "Email delivery is not configured. Deliver this one-time token through a trusted channel.",
    });
  }));
  api.post("/invitations/accept", asyncRoute(async (req, res) => {
    const input = parseOrThrow(acceptInvitationSchema, req.body);
    const accepted = await store.acceptInvitation(
      hashRefreshToken(input.token),
      req.authUser!.id,
      req.authUser!.email,
    );
    if (!accepted) throw new AppError(400, "INVITATION_INVALID", "Invitation is expired, invalid, or already accepted");
    res.json({ data: accepted });
  }));
  api.get("/organizations/:organizationId/teams", requireMembership, asyncRoute(async (req, res) => {
    const teams = await store.listTeams(pathParam(req, "organizationId"));
    res.json({ data: teams });
  }));
  api.post("/organizations/:organizationId/teams", requireMembership, allowRoles("owner", "project_manager"), asyncRoute(async (req, res) => {
    const input = parseOrThrow(teamSchema, req.body);
    const team = await store.createTeam({
      organizationId: pathParam(req, "organizationId"),
      actorId: req.authUser!.id,
      name: input.name,
      memberIds: input.memberIds,
    });
    res.status(201).json({ data: team });
  }));
  api.get("/organizations/:organizationId/projects", requireMembership, asyncRoute(async (req, res) => {
    const page = parseOrThrow(paginationSchema, req.query);
    const search = z.string().max(100).catch("").parse(req.query.search);
    const projects = await store.listProjects(
      pathParam(req, "organizationId"),
      page.limit,
      page.offset,
      search,
      req.authUser!.id,
      req.membershipRole,
    );
    res.json({ data: projects, pagination: { limit: page.limit, offset: page.offset } });
  }));
  api.post("/organizations/:organizationId/projects", requireMembership, allowRoles("owner", "project_manager"), asyncRoute(async (req, res) => {
    const input = parseOrThrow(projectSchema, req.body);
    const project = await store.createProject({
      organizationId: pathParam(req, "organizationId"),
      actorId: req.authUser!.id,
      teamId: input.teamId ?? null,
      name: input.name,
      description: input.description ?? null,
    });
    res.status(201).json({ data: project });
  }));
  api.get("/organizations/:organizationId/projects/:projectId/milestones", requireMembership, asyncRoute(async (req, res) => {
    const milestones = await store.listMilestones(pathParam(req, "organizationId"), pathParam(req, "projectId"));
    res.json({ data: milestones });
  }));
  api.post("/organizations/:organizationId/projects/:projectId/milestones", requireMembership, allowRoles("owner", "project_manager"), asyncRoute(async (req, res) => {
    const input = parseOrThrow(milestoneSchema, req.body);
    const milestone = await store.createMilestone({
      organizationId: pathParam(req, "organizationId"),
      projectId: pathParam(req, "projectId"),
      actorId: req.authUser!.id,
      name: input.name,
      dueAt: input.dueAt ?? null,
    });
    res.status(201).json({ data: milestone });
  }));
  api.get("/organizations/:organizationId/projects/:projectId/tasks", requireMembership, asyncRoute(async (req, res) => {
    const projectId = pathParam(req, "projectId");
    const page = parseOrThrow(paginationSchema, req.query);
    const tasks = await store.listTasks(pathParam(req, "organizationId"), projectId, page.limit, page.offset);
    res.json({ data: tasks, pagination: { limit: page.limit, offset: page.offset } });
  }));
  api.post("/organizations/:organizationId/projects/:projectId/tasks", requireMembership, allowRoles("owner", "project_manager", "team_member"), asyncRoute(async (req, res) => {
    const projectId = pathParam(req, "projectId");
    const input = parseOrThrow(taskSchema, req.body);
    const task = await store.createTask({
      organizationId: pathParam(req, "organizationId"),
      projectId,
      actorId: req.authUser!.id,
      actorRole: req.membershipRole!,
      milestoneId: input.milestoneId ?? null,
      parentTaskId: null,
      title: input.title,
      description: input.description ?? null,
      status: input.status as TaskStatus,
      assigneeId: input.assigneeId ?? null,
      dueAt: input.dueAt ?? null,
    });
    res.status(201).json({ data: task });
  }));
  api.get("/organizations/:organizationId/tasks/:taskId/subtasks", requireMembership, asyncRoute(async (req, res) => {
    const subtasks = await store.listSubtasks(pathParam(req, "organizationId"), pathParam(req, "taskId"));
    res.json({ data: subtasks });
  }));
  api.post("/organizations/:organizationId/tasks/:taskId/subtasks", requireMembership, allowRoles("owner", "project_manager", "team_member"), asyncRoute(async (req, res) => {
    const input = parseOrThrow(subtaskSchema, req.body);
    const task = await store.createSubtask({
      organizationId: pathParam(req, "organizationId"),
      parentTaskId: pathParam(req, "taskId"),
      actorId: req.authUser!.id,
      actorRole: req.membershipRole!,
      title: input.title,
      description: input.description ?? null,
      status: input.status as TaskStatus,
      assigneeId: input.assigneeId ?? null,
      dueAt: input.dueAt ?? null,
    });
    res.status(201).json({ data: task });
  }));
  api.patch("/organizations/:organizationId/tasks/:taskId", requireMembership, allowRoles("owner", "project_manager", "team_member"), asyncRoute(async (req, res) => {
    const taskId = pathParam(req, "taskId");
    const input = parseOrThrow(taskUpdateSchema, req.body);
    const { expectedVersion, ...changes } = input;
    const task = await store.updateTask({
      organizationId: pathParam(req, "organizationId"),
      taskId,
      actorId: req.authUser!.id,
      actorRole: req.membershipRole!,
      expectedVersion,
      changes,
    });
    res.json({ data: task });
  }));
  api.post("/organizations/:organizationId/tasks/:taskId/comments", requireMembership, allowRoles("owner", "project_manager", "team_member"), asyncRoute(async (req, res) => {
    const taskId = pathParam(req, "taskId");
    const input = parseOrThrow(commentSchema, req.body);
    const comment = await store.addComment({
      organizationId: pathParam(req, "organizationId"),
      taskId,
      actorId: req.authUser!.id,
      actorRole: req.membershipRole!,
      body: input.body,
    });
    if (!comment) throw new AppError(404, "NOT_FOUND", "Task not found");
    res.status(201).json({ data: comment });
  }));
  api.get("/organizations/:organizationId/tasks/:taskId/comments", requireMembership, asyncRoute(async (req, res) => {
    const page = parseOrThrow(paginationSchema, req.query);
    const comments = await store.listComments(
      pathParam(req, "organizationId"),
      pathParam(req, "taskId"),
      page.limit,
      page.offset,
    );
    res.json({ data: comments, pagination: { limit: page.limit, offset: page.offset } });
  }));
  api.get("/organizations/:organizationId/workflows/rules", requireMembership, asyncRoute(async (req, res) => {
    const rules = await store.listWorkflowRules(pathParam(req, "organizationId"));
    res.json({ data: rules });
  }));
  api.post("/organizations/:organizationId/workflows/rules", requireMembership, allowRoles("owner", "project_manager"), asyncRoute(async (req, res) => {
    const input = parseOrThrow(workflowRuleSchema, req.body);
    const rule = await store.createWorkflowRule({
      organizationId: pathParam(req, "organizationId"),
      actorId: req.authUser!.id,
      name: input.name,
      triggerStatus: input.triggerStatus,
      actionAssigneeId: input.actionAssigneeId ?? null,
      actionStatus: input.actionStatus ?? null,
    });
    res.status(201).json({ data: rule });
  }));
  api.get("/organizations/:organizationId/tasks/:taskId/attachments", requireMembership, asyncRoute(async (req, res) => {
    const attachments = await store.listAttachments(
      pathParam(req, "organizationId"),
      pathParam(req, "taskId"),
    );
    res.json({ data: attachments });
  }));
  api.post(
    "/organizations/:organizationId/tasks/:taskId/attachments",
    requireMembership,
    allowRoles("owner", "project_manager", "team_member"),
    upload.single("file"),
    asyncRoute(async (req, res) => {
      if (!req.file) throw new AppError(400, "VALIDATION_ERROR", "A file is required");
      const organizationId = pathParam(req, "organizationId");
      const taskId = pathParam(req, "taskId");
      const safeName = req.file.originalname.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 180);
      const objectKey = `${organizationId}/${taskId}/${randomUUID()}-${safeName}`;
      const root = process.env.ATTACHMENT_ROOT
        ? join(process.cwd(), process.env.ATTACHMENT_ROOT)
        : join(process.cwd(), "storage", "attachments");
      const filePath = join(root, objectKey);
      await mkdir(dirname(filePath), { recursive: true });
      await writeFile(filePath, req.file.buffer, { flag: "wx", mode: 0o600 });
      const attachment = await store.createAttachment({
        organizationId,
        taskId,
        uploadedBy: req.authUser!.id,
        objectKey,
        originalName: req.file.originalname,
        mediaType: req.file.mimetype || "application/octet-stream",
        byteSize: req.file.size,
      });
      if (!attachment) {
        throw new AppError(404, "NOT_FOUND", "Task not found");
      }
      res.status(201).json({ data: attachment });
    }),
  );
  api.get("/organizations/:organizationId/attachments/:attachmentId", requireMembership, asyncRoute(async (req, res) => {
    const organizationId = pathParam(req, "organizationId");
    const attachmentId = pathParam(req, "attachmentId");
    const attachment = await store.getAttachment(organizationId, attachmentId);
    if (!attachment) throw new AppError(404, "NOT_FOUND", "Attachment not found");
    const root = process.env.ATTACHMENT_ROOT
      ? join(process.cwd(), process.env.ATTACHMENT_ROOT)
      : join(process.cwd(), "storage", "attachments");
    const filePath = join(root, attachment.objectKey);
    if (!filePath.startsWith(root)) throw new AppError(404, "NOT_FOUND", "Attachment not found");
    const buffer = await readFile(filePath).catch(() => null);
    if (!buffer) throw new AppError(404, "NOT_FOUND", "Attachment file not found");
    res.setHeader("Content-Type", attachment.mediaType);
    res.setHeader("Content-Disposition", `inline; filename="${attachment.originalName.replace(/["\r\n]/g, "_")}"`);
    res.send(buffer);
  }));
  api.get("/organizations/:organizationId/notifications", requireMembership, asyncRoute(async (req, res) => {
    const page = parseOrThrow(paginationSchema, req.query);
    const notifications = await store.listNotifications(
      pathParam(req, "organizationId"),
      req.authUser!.id,
      page.limit,
      page.offset,
    );
    res.json({ data: notifications, pagination: { limit: page.limit, offset: page.offset } });
  }));
  api.patch("/organizations/:organizationId/notifications/:notificationId/read", requireMembership, asyncRoute(async (req, res) => {
    const notification = await store.markNotificationRead(
      pathParam(req, "organizationId"),
      req.authUser!.id,
      pathParam(req, "notificationId"),
    );
    if (!notification) throw new AppError(404, "NOT_FOUND", "Notification not found");
    res.json({ data: notification });
  }));
  api.get("/organizations/:organizationId/activity", requireMembership, asyncRoute(async (req, res) => {
    const page = parseOrThrow(paginationSchema, req.query);
    const events = await store.listActivity(pathParam(req, "organizationId"), page.limit, page.offset);
    res.json({ data: events, pagination: { limit: page.limit, offset: page.offset } });
  }));
  api.get("/organizations/:organizationId/events", requireMembership, (req, res) => {
    const organizationId = pathParam(req as AuthenticatedRequest, "organizationId");
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders();
    res.write(": connected\n\n");
    let stopped = false;
    let cursor = 0;
    const timer = setInterval(() => {
      if (stopped) return;
      void store.listActivity(organizationId, 100, 0).then((events) => {
        const unseen = events.slice().reverse().filter((event) => cursor === 0 || new Date(event.createdAt).getTime() > cursor);
        for (const event of unseen) {
          cursor = new Date(event.createdAt).getTime();
          res.write(`event: activity\ndata: ${JSON.stringify(event)}\n\n`);
        }
      }).catch(() => undefined);
    }, 1500);
    req.on("close", () => {
      stopped = true;
      clearInterval(timer);
    });
  });
  app.use("/api/v1", api);

  app.use((_req, res) => res.status(404).json({ error: { code: "NOT_FOUND", message: "Resource not found" } }));
  app.use((error: unknown, req: Request, res: Response, _next: NextFunction) => {
    const appError = error instanceof AppError ? error : null;
    if (!appError) {
      console.error(JSON.stringify({
        level: "error",
        requestId: res.locals.requestId,
        method: req.method,
        path: req.path,
        error: error instanceof Error ? error.message : "unknown error",
      }));
    }
    const parserStatus = typeof error === "object" && error !== null && "status" in error
      ? Number(error.status)
      : 0;
    const isPayloadError = parserStatus === 400 || parserStatus === 413;
    const status = appError?.status ?? (isPayloadError ? parserStatus : 500);
    res.status(status).json({
      error: {
        code: appError?.code ?? (isPayloadError ? "INVALID_REQUEST_BODY" : "INTERNAL_ERROR"),
        message: appError?.message ?? (isPayloadError ? "Request body is invalid or too large" : "An unexpected error occurred"),
        requestId: res.locals.requestId,
      },
    });
  });
  return app;
}
