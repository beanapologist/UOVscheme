import { Suspense } from "react";
import { Passport } from "@/components/blocks/passport/Passport";

export const metadata = {
    title: "Agent Passport - SilentVerify",
    description: "Wallet-bound, hash-chained, post-quantum audit trail for agents",
};

export default function Page() {
    return (
        <Suspense fallback={null}>
            <Passport />
        </Suspense>
    );
}
