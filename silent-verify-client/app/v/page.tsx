import { PortableVerify } from "@/components/blocks/portable/PortableVerify";

export const metadata = {
    title: "Verify a certificate - SilentVerify",
    description: "Verify a SilentVerify certificate in your browser, with no server trust",
};

export default function Page() {
    return <PortableVerify />;
}
