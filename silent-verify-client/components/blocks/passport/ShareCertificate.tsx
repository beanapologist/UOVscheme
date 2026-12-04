"use client";

import { useState, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/Card";
import { buildCertPdf, buildPrintHtml, loadLogoBytes, qrDataUrl } from "@/lib/passport/export";
import { encodeCompactCert, toCompactCert, verificationLink } from "@/lib/passport/portable";
import type { CertWire } from "@/lib/passport/trail";
import type { Wire } from "@/types";
import { toMessage } from "@/utils/functions";

function saveBlob(bytes: Uint8Array, type: string, filename: string) {
    const blob = new Blob([new Uint8Array(bytes)], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
}

type ShareProps = {
    wire: CertWire | Wire;
    label: string;
    title?: string;
};

export function ShareCertificate({ wire: input, label, title = "4. Share this certificate" }: ShareProps) {
    const wire = input as unknown as CertWire;
    const origin = useSyncExternalStore(
        () => () => undefined,
        () => window.location.origin,
        () => null
    );
    const [busy, setBusy] = useState(false);

    const compact = toCompactCert(wire);
    const link = origin ? verificationLink(origin, compact) : null;
    const payloadLength = encodeCompactCert(compact).length;

    const qr = useQuery({
        queryKey: ["portable", "qr", link],
        enabled: link !== null,
        queryFn: () => qrDataUrl(link as string),
        retry: false,
    });

    const downloadPdf = async () => {
        if (!link) return;
        setBusy(true);
        try {
            const bytes = await buildCertPdf({ wire, link, logo: await loadLogoBytes() });
            saveBlob(bytes, "application/pdf", `silentverify-${label}.pdf`);
        } catch (err) {
            toast.error(toMessage(err));
        } finally {
            setBusy(false);
        }
    };

    const printCertificate = () => {
        if (!link || !qr.data) return;
        const win = window.open("", "_blank");
        if (!win) {
            toast.error("Allow pop-ups to print, or use Download PDF");
            return;
        }
        win.document.write(buildPrintHtml({ wire, link, qr: qr.data }));
        win.document.close();
    };

    const downloadJson = () => {
        const bytes = new TextEncoder().encode(JSON.stringify(wire, null, 2));
        saveBlob(bytes, "application/json", `silentverify-${label}.json`);
    };

    return (
        <Card data-testid="share-certificate">
            <CardHeader>
                <CardTitle>{title}</CardTitle>
                <CardDescription>
                    Scan the QR code on a phone or open the link to verify this entry in any browser. The check needs
                    the issuer fingerprint you trust, not the one inside the link.
                </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4 sm:flex-row sm:items-start">
                <div className="flex size-64 shrink-0 items-center justify-center rounded-lg bg-white p-2">
                    {qr.data && (
                        // eslint-disable-next-line @next/next/no-img-element -- data URL from qrcode, not optimizable
                        <img src={qr.data} alt="QR code linking to the verifier" width={240} height={240} data-testid="share-qr" />
                    )}
                    {qr.isError && <p className="text-center text-sm text-error">{toMessage(qr.error)}</p>}
                    {!qr.data && !qr.isError && <p className="text-sm text-muted-foreground">Generating…</p>}
                </div>
                <div className="flex min-w-0 flex-1 flex-col gap-3">
                    <p className="text-sm text-muted-foreground">
                        QR and link carry this entry without its public key ({payloadLength} characters). The verifier
                        fetches the key by fingerprint and rejects any key that does not hash to the trusted value.
                        This checks this entry alone; export the full bundle to check the chain.
                    </p>
                    {link && (
                        <code className="block break-all rounded-md bg-muted p-2 text-xs" data-testid="share-link">
                            {link}
                        </code>
                    )}
                    <div className="flex flex-wrap gap-2">
                        <Button variant="outline" onClick={downloadPdf} disabled={!link || busy} data-testid="download-pdf">
                            {busy ? "Building PDF…" : "Download PDF"}
                        </Button>
                        <Button variant="outline" onClick={printCertificate} disabled={!link || !qr.data} data-testid="print-certificate">
                            Print QR + JSON
                        </Button>
                        <Button variant="outline" onClick={downloadJson} data-testid="download-json">
                            Download JSON
                        </Button>
                    </div>
                </div>
            </CardContent>
        </Card>
    );
}
