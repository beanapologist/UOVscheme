import type { Metadata } from "next";
import { DM_Sans } from "next/font/google";
import "@/styles/globals.css";
import { Footer, Header } from "@/components/layout";
import { Toaster } from "sonner";
import { QueryProvider } from "@/providers";
import { ClientProviders } from "@/providers/ClientProviders";

const dmSans = DM_Sans({
    variable: "--font-dm",
    subsets: ["latin"],
});

export const metadata: Metadata = {
    title: "SilentVerify - Agent PKI & Chain State Certificates",
    description: "",
};

export default function RootLayout({
    children,
}: Readonly<{
    children: React.ReactNode;
}>) {
    return (
        <html lang="en" className={`${dmSans.variable} h-full antialiase`}>
            <body className="min-h-full flex flex-col">
                <QueryProvider>
                    <ClientProviders>
                        <Header />
                        <main className="flex-1 flex flex-col">{children}</main>
                        <Footer />
                        <Toaster
                            theme="dark"
                            visibleToasts={8}
                            toastOptions={{
                                classNames: {
                                    toast: "flex items-start!",
                                    title: "p-0! m-0!",
                                    description: "p-0! m-0!"
                                },
                            }}
                        />
                    </ClientProviders>
                </QueryProvider>
            </body>
        </html>
    );
}
