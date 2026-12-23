import { expect, it } from "vitest";
import { portfolioMedia } from "../src/lib/portfolio-media";
const show = (url, type = "link") => portfolioMedia({ url, type });

it.each([
  "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10", "https://youtu.be/dQw4w9WgXcQ?si=x", "https://m.youtube.com/shorts/dQw4w9WgXcQ", "https://www.youtube.com/embed/dQw4w9WgXcQ",
])("embeds %s through the privacy-enhanced player", url => {
  expect(show(url)).toMatchObject({ kind: "video", provider: "YouTube", embedUrl: "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1&rel=0" });
});
it("embeds public and unlisted Vimeo videos", () => {
  expect(show("https://vimeo.com/76979871").embedUrl).toBe("https://player.vimeo.com/video/76979871?autoplay=1&dnt=1");
  expect(show("https://vimeo.com/76979871/ab12cd34ef").embedUrl).toContain("h=ab12cd34ef");
});
it("does not embed look-alike hosts or malformed ids", () => {
  for (const url of ["https://youtube.com.attacker.example/watch?v=dQw4w9WgXcQ", "https://notyoutube.com/watch?v=dQw4w9WgXcQ", "https://www.youtube.com/watch?v=%22onload%3D", "https://vimeo.com/channels/staff"]) {
    expect(show(url, "video").kind, url).toBe("link");
  }
});
it("drops anything that is not a plain web address", () => {
  for (const url of ["javascript:alert(1)", "data:text/html,x", "ftp://example.test/a", "https://user:pass@example.test", "not a url"]) expect(show(url, "image"), url).toBeNull();
});
it("shows images as images and the rest as links", () => {
  expect(show("https://cdn.example.test/a.png", "image")).toEqual({ kind: "image", url: "https://cdn.example.test/a.png" });
  expect(show("https://www.behance.net/x")).toEqual({ kind: "link", url: "https://www.behance.net/x", host: "behance.net" });
});
