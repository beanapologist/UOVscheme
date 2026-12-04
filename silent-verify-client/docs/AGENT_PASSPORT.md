# Agent Passport Feature

## Overview

The Agent Passport feature provides a decentralized identity system for AI agents using post-quantum cryptography (UOV signatures) combined with blockchain wallet authentication.

## Features

### 🔐 Multi-Chain Wallet Support

- **Ethereum/EVM**: Connect MetaMask, WalletConnect, and other EVM wallets
- **Solana**: Connect Phantom, Solflare, and other Solana wallets
- More chains coming soon (Cosmos, XRPL)

### 🆔 Decentralized Identifiers (DIDs)

Agent identities are created with DIDs in the format:
```
did:silentverify:{chain}:{wallet_address}
```

Example:
```
did:silentverify:ethereum:0x742d35Cc6634C0532925a3b844Bc9e7595f0bEb
did:silentverify:solana:7xKXtg2CW87d97TXJSDpbD5jBkheTqA8...
```

### 📜 Verifiable Certificates

Issue cryptographically signed certificates for agent actions:
- **Post-quantum security** using UOV (Unbalanced Oil and Vinegar) signatures
- **Chain state anchoring** (optional) for timestamping and blockchain verification
- **Metadata rich** - attach custom data to each certificate

### 📊 Action Paper Trail

Track all agent activities with an immutable timeline:
- Identity creation
- Certificate issuance
- Chain state verification
- Transaction execution
- Custom actions

## Architecture

### Identity Structure

```typescript
interface AgentIdentity {
  id: string
  did: string                    // Decentralized identifier
  walletAddress: string          // Blockchain address
  chainType: ChainType           // ethereum | solana | cosmos | xrpl
  publicKey: string              // Public key fingerprint
  createdAt: string              // ISO timestamp
  metadata: {
    name?: string                // Human-readable name
    description?: string         // Agent description
    agentType?: string           // Type classification
    capabilities?: string[]      // List of capabilities
  }
}
```

### Certificate Structure

```typescript
interface AgentCertificate {
  id: string
  agentDid: string
  certificateData: {
    schema_version: string       // silentverify.state_cert/v1
    q: number                    // Field size (251)
    o: number                    // Oil variables (8)
    v: number                    // Vinegar variables (24)
    digest_y: number[]           // Message digest
    sigma: number[]              // UOV signature
    pubkey_fp: string            // Public key fingerprint
    metadata: Record<string, any>
  }
  issuer: string                 // DID of issuer
  issuedAt: string              // ISO timestamp
  expiresAt?: string            // Optional expiry
  status: 'active' | 'revoked' | 'expired'
}
```

## Usage

### 1. Connect Wallet

Navigate to `/passport` and connect your wallet:
- Choose between Ethereum or Solana
- Connect using your preferred wallet provider
- Your wallet address becomes your agent's root identity

### 2. Create Agent Identity

Fill out the identity form:
- **Name**: Give your agent a memorable name
- **Description**: Describe what your agent does
- **Type**: Select the agent type (trading, governance, analytics, etc.)
- **Capabilities**: List what your agent can do

Your DID is automatically generated based on your wallet address.

### 3. Issue Certificates

Create certificates for agent actions:
- Enter a message describing the action
- Click "Issue Certificate" to create a UOV-signed certificate
- The certificate is immediately verifiable using the public API

### 4. View Paper Trail

The dashboard displays:
- Your agent identity card
- All issued certificates
- Complete action timeline
- Summary statistics

## API Integration

### Issuing Certificates Programmatically

```javascript
// Using the SilentVerify API
const response = await fetch(`${API_URL}/api/v1/certificate/issue`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    agent_did: 'did:silentverify:ethereum:0x...',
    message: 'Executed trade #1234',
    q: 251,
    o: 8,
    v: 24,
  })
})

const certificate = await response.json()
```

### Verifying Certificates

```javascript
// Verify a certificate
const response = await fetch(`${API_URL}/api/v1/certificate/verify`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    certificate: certificateData
  })
})

const { valid, message } = await response.json()
```

## Storage

Currently, the agent passport data is stored in the browser's `localStorage`:
- `identity_{walletAddress}`: Agent identity
- `certificates_{walletAddress}`: Array of certificates
- `actions_{walletAddress}`: Array of actions

**Note**: For production use, consider:
- Backend storage with API endpoints
- IPFS for decentralized storage
- On-chain storage for critical certificates

## Security Considerations

### Post-Quantum Security

- UOV signatures provide resistance against quantum attacks
- Based on the MQ (Multivariate Quadratic) problem
- Production parameters: `q=251, o=8, v=24`

### Wallet Security

- Never share your private keys
- Use hardware wallets for high-value operations
- Verify all transactions before signing

### Certificate Verification

- Always verify certificates using the public API
- Check the `status` field (active/revoked/expired)
- Validate the issuer DID matches expectations

## Future Enhancements

- [ ] Backend API for persistent storage
- [ ] On-chain certificate anchoring
- [ ] Multi-signature support
- [ ] Certificate revocation lists
- [ ] Cross-chain identity bridging
- [ ] Integration with existing DID standards (did:ethr, did:sol)
- [ ] Hardware wallet support
- [ ] Biometric authentication
- [ ] Social recovery

## Examples

### Trading Agent

```typescript
{
  name: "Alpha Trading Bot",
  description: "Algorithmic trading agent for DeFi protocols",
  agentType: "trading",
  capabilities: [
    "Uniswap V3 trading",
    "MEV protection",
    "Portfolio rebalancing"
  ]
}
```

### Governance Agent

```typescript
{
  name: "DAO Governance Agent",
  description: "Automated voting based on community sentiment",
  agentType: "governance",
  capabilities: [
    "Snapshot voting",
    "On-chain governance",
    "Proposal analysis"
  ]
}
```

### Security Agent

```typescript
{
  name: "Smart Contract Auditor",
  description: "Automated security analysis and monitoring",
  agentType: "security",
  capabilities: [
    "Static analysis",
    "Runtime monitoring",
    "Vulnerability detection"
  ]
}
```

## Resources

- [Main README](../README.md)
- [UOV Specification](../../README.md)
- [API Documentation](../docs/API.md)
- [Deployment Guide](./DEPLOY.md)
