// The verifier is the same code the web client runs; this file is the only place that reaches into it.
export {
    resolvePublicKey,
    type KeySource,
    verifyCertificateLocally,
    type LocalCertVerdict,
} from "../../../silent-verify-client/lib/passport/portable";
export { verifyTrail, type CertWire, type TrailEntry, type TrailVerification } from "../../../silent-verify-client/lib/passport/trail";
export { type PublicMapWire } from "../../../silent-verify-client/lib/passport/uov";
