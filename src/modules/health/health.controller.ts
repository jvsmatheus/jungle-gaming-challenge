import { Controller, Get, Inject, Res } from "@nestjs/common";
import { HealthService } from "./health.service";

@Controller("health")
export class HealthController {
  constructor(@Inject(HealthService) private readonly health: HealthService) {}

  @Get("live")
  live() { return { status: "ok" }; }

  @Get("ready")
  async ready(@Res({ passthrough: true }) response: { status(code: number): unknown }) {
    const result = await this.health.ready();
    response.status(result.status === "ok" ? 200 : 503);
    return result;
  }
}
