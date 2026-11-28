import type { MetadataRoute } from "next";
import { getMetadataBaseUrl } from "@/lib/site-config";

export default function robots(): MetadataRoute.Robots {
  const baseUrl = getMetadataBaseUrl().toString().replace(/\/+$/, "");
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: ["/api/", "/dashboard/", "/super-admin/", "/member/"],
      },
    ],
    host: baseUrl,
  };
}
