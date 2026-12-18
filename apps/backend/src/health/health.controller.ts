import { Controller, Get, Optional, ServiceUnavailableException } from "@nestjs/common";
import { RealtimeClusterService } from "../realtime/realtime-cluster.service";

import { PrismaService } from "../prisma/prisma.service";

@Controller("health")
export class HealthController {
  constructor(private readonly prisma: PrismaService, @Optional() private readonly cluster?: RealtimeClusterService) {}

  @Get()
  check() {
    return { status: "ok" };
  }

  @Get("ready")
  async ready() {
    try {
      await this.prisma.db.$queryRaw`SELECT 1`;
      if (this.cluster && !await this.cluster.ready()) throw new Error("Realtime unavailable");
      return { status: "ready" };
    } catch {
      throw new ServiceUnavailableException({ status: "not_ready" });
    }
  }
}
