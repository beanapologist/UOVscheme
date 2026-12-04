import QRCode from "qrcode";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import type { CertWire } from "./trail";

export async function qrDataUrl(text: string): Promise<string> {
    try {
        return await QRCode.toDataURL(text, { errorCorrectionLevel: "M", margin: 2, width: 320 });
    } catch {
        throw new Error("This certificate is too large for a QR code. Use the PDF or JSON export instead.");
    }
}

function dataUrlBytes(dataUrl: string): Uint8Array {
    const bin = atob(dataUrl.slice(dataUrl.indexOf(",") + 1));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
}

function chunk(text: string, size: number): string[] {
    const out: string[] = [];
    for (let i = 0; i < text.length; i += size) out.push(text.slice(i, i + size));
    return out;
}

export type CertPdfInput = {
    wire: CertWire;
    link: string;
};

/**
 * One-page certificate with a scannable QR code. The full certificate JSON, including the public
 * key, is attached so the PDF can be verified offline without any network access.
 */
export async function buildCertPdf({ wire, link }: CertPdfInput): Promise<Uint8Array> {
    const pdf = await PDFDocument.create();
    const page = pdf.addPage([612, 792]);
    const sans = await pdf.embedFont(StandardFonts.Helvetica);
    const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
    const mono = await pdf.embedFont(StandardFonts.Courier);
    const ink = rgb(0.1, 0.1, 0.12);
    const muted = rgb(0.4, 0.4, 0.45);

    page.drawText("SilentVerify certificate", { x: 48, y: 740, size: 22, font: bold, color: ink });

    const qr = await pdf.embedPng(dataUrlBytes(await qrDataUrl(link)));
    const qrSize = 210;
    page.drawImage(qr, { x: 612 - 48 - qrSize, y: 740 - qrSize, width: qrSize, height: qrSize });

    const rows: Array<[string, string]> = [
        ["Type", String(wire.metadata.cert_type ?? "agent")],
        ["Agent DID", String(wire.metadata.agent_did ?? "-")],
        ["Schema", wire.schema_version],
        ["Parameters", `q=${wire.q} o=${wire.o} v=${wire.v}`],
        ["Expires (unix)", String(wire.metadata.expires_at_unix ?? "-")],
        ["Issuer fingerprint", wire.pubkey_fp],
    ];
    let y = 700;
    for (const [label, value] of rows) {
        page.drawText(label, { x: 48, y, size: 9, font: bold, color: muted });
        y -= 14;
        for (const line of chunk(value, 62)) {
            page.drawText(line, { x: 48, y, size: 10, font: mono, color: ink });
            y -= 13;
        }
        y -= 6;
    }

    y = 440;
    page.drawText("Verify this certificate", { x: 48, y, size: 12, font: bold, color: ink });
    y -= 18;
    page.drawText("Scan the QR code or open the link below. Verification runs in your browser.", {
        x: 48,
        y,
        size: 10,
        font: sans,
        color: muted,
    });
    y -= 16;
    for (const line of chunk(link, 78)) {
        page.drawText(line, { x: 48, y, size: 7.5, font: mono, color: ink });
        y -= 10;
    }

    const json = JSON.stringify(wire, null, 2);
    await pdf.attach(new TextEncoder().encode(json), "silentverify-cert.json", {
        mimeType: "application/json",
        description: "Full certificate with the issuer public key",
        creationDate: new Date(),
        modificationDate: new Date(),
    });
    pdf.setTitle("SilentVerify certificate");
    pdf.setProducer("SilentVerify");

    return pdf.save();
}
