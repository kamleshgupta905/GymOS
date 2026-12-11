import type { MetadataRoute } from "next";
import { getMetadataBaseUrl } from "@/lib/site-config";

export default function robots(): MetadataRoute.Robots {
  const baseUrl = getMetadataBaseUrl().toString().replace(/\/+$/, "");
  return {
    rules: [
      {
        userAgent: "*",
        allow: ["/", "/pricing", "/features", "/contact", "/member"],
        disallow: ["/api/", "/dashboard/", "/super-admin/"],
      },
    ],
    host: baseUrl,
  };
}
