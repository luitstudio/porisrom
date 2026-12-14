import { HttpErrorFilter } from "./operations/http-error.filter";
import cookieParser from "cookie-parser";
import { ValidationPipe } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";

import { AppModule } from "./app.module";
import { frontendOrigins } from "./auth/production-auth-config";
import { securityHeaders } from "./security-headers";
import { registerPublicUploads } from "./static-uploads";
import { resolveTrustProxy } from "./trust-proxy";

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  app.enableShutdownHooks();
  app.disable("x-powered-by");
  app.set("trust proxy", resolveTrustProxy(process.env.TRUSTED_PROXY));
  app.use(securityHeaders());

  app.use(cookieParser());
  app.useGlobalFilters(new HttpErrorFilter());
  await registerPublicUploads(app);
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  app.enableCors({
    origin: frontendOrigins(),
    credentials: true,
  });

  const port = process.env.PORT ? Number(process.env.PORT) : 4000;
  await app.listen(port, process.env.HOST ?? "0.0.0.0");
  console.log(JSON.stringify({ event: "backend_listening", port }));
}

bootstrap();
