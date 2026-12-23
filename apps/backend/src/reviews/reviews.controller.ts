import { Body, Controller, Get, Param, Post, UseGuards } from "@nestjs/common";

import { CurrentUser, type CurrentUserPayload } from "../auth/decorators/current-user.decorator";
import { Roles } from "../auth/decorators/roles.decorator";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { OptionalJwtAuthGuard } from "../auth/guards/optional-jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { CreateReviewDto } from "./dto/create-review.dto";
import { ReviewsService } from "./reviews.service";

@Controller()
export class ReviewsController {
  constructor(private readonly reviewsService: ReviewsService) {}

  @Post("work-assignments/:id/reviews")
  @UseGuards(JwtAuthGuard)
  create(
    @CurrentUser() user: CurrentUserPayload,
    @Param("id") id: string,
    @Body() dto: CreateReviewDto,
  ) {
    return this.reviewsService.create(user.userId, id, dto);
  }

  @Get("freelancers/me/reviews")
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles("freelancer")
  listOwnForFreelancer(@CurrentUser() user: CurrentUserPayload) {
    return this.reviewsService.listOwnForFreelancer(user.userId);
  }

  @Get("freelancers/:id/reviews")
  @UseGuards(OptionalJwtAuthGuard)
  listForFreelancer(@Param("id") id: string, @CurrentUser() viewer?: CurrentUserPayload) {
    return this.reviewsService.listForFreelancer(id, viewer?.userId);
  }

  @Get("companies/:id/reviews")
  @UseGuards(OptionalJwtAuthGuard)
  listForCompany(@Param("id") id: string, @CurrentUser() viewer?: CurrentUserPayload) {
    return this.reviewsService.listForCompany(id, viewer?.userId);
  }
}
