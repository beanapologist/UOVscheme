import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
    return {
        name: "SilentVerify",
        short_name: "SilentVerify",
        description: "Verify agent passport certificates offline, in your browser",
        start_url: "/v",
        scope: "/",
        display: "standalone",
        background_color: "#0b0b0f",
        theme_color: "#0b0b0f",
        icons: [
            {
                src: "/img/silentverify-logo.png",
                sizes: "any",
                type: "image/png",
            },
        ],
    };
}
