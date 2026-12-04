# Agent Passport Quick Start

## Setup (5 minutes)

### 1. Install Dependencies
```bash
cd silent-verify-client
yarn install
```

### 2. Configure Environment
Create `.env.local`:
```bash
NEXT_PUBLIC_API_URL=http://localhost:8765
NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID=your_project_id
```

Get a free WalletConnect Project ID: https://cloud.walletconnect.com/

### 3. Start Development Server
```bash
yarn dev
```

Visit: http://localhost:3000/passport

## First Agent Identity (2 minutes)

### Step 1: Connect Wallet
1. Click "Ethereum / EVM" or "Solana" tab
2. Click "Connect Wallet"
3. Approve connection in your wallet

### Step 2: Create Identity
Fill in the form:
- **Name**: "My First Agent"
- **Description**: "Testing SilentVerify Agent Passport"
- **Type**: Select from dropdown (e.g., "Trading Agent")
- **Capabilities**: "API calls, Data analysis"

Click "Create Agent Identity"

### Step 3: Issue Certificate
In the certificates section:
1. Enter message: "First test action"
2. Click "Issue Certificate"
3. See it appear in both the certificates list and action timeline

### Step 4: View Paper Trail
Your dashboard now shows:
- ✅ Identity card with your DID
- ✅ 1 active certificate
- ✅ 2 total actions (identity created + certificate issued)

## Example Use Cases

### Trading Bot
```
Name: Alpha Trading Bot
Type: Trading Agent
Capabilities: DeFi trading, MEV protection, Portfolio rebalancing

Certificates:
- "Executed trade #1: Bought 10 ETH at $3,500"
- "Executed trade #2: Sold 5 ETH at $3,550"
- "Rebalanced portfolio: 60% ETH, 30% BTC, 10% stables"
```

### Governance Agent
```
Name: DAO Governance Bot
Type: Governance Agent
Capabilities: Snapshot voting, On-chain governance, Proposal analysis

Certificates:
- "Voted YES on Proposal #42: Treasury allocation"
- "Voted NO on Proposal #43: Fee increase"
- "Delegated 1000 tokens to 0x123..."
```

### Analytics Agent
```
Name: Market Analytics Bot
Type: Analytics Agent
Capabilities: Price tracking, Sentiment analysis, Trend detection

Certificates:
- "Generated daily report: Market sentiment bullish"
- "Alert: BTC volatility spike detected"
- "Completed analysis: Top 100 DeFi protocols"
```

## Features Walkthrough

### Multi-Chain Support
- **Ethereum**: Works with any EVM chain (Mainnet, Arbitrum, Base, Optimism, etc.)
- **Solana**: Full Solana wallet adapter integration
- **Future**: Cosmos, XRPL coming soon

### DID Format
Your agent's decentralized identifier:
```
did:silentverify:ethereum:0x742d35Cc6634C0532925a3b844Bc9e7595f0bEb
did:silentverify:solana:7xKXtg2CW87d97TXJSDpbD5jBkheTqA83zJ27UkbMSN
```

### Post-Quantum Security
Every certificate uses UOV signatures:
- **Field**: GF(251)
- **Oil variables**: 8
- **Vinegar variables**: 24
- **Security**: Resistant to quantum attacks

### Paper Trail
Every action is recorded:
- 🟦 Identity Created
- 🟪 Certificate Issued
- 🟩 Chain State Verified
- 🟨 Transaction Executed

## Development Tips

### Testing Multiple Agents
Use different wallets or switch networks to test multiple agent identities.

### Clearing Data
Open browser console:
```javascript
// Clear specific agent
localStorage.removeItem('identity_0x...')
localStorage.removeItem('certificates_0x...')
localStorage.removeItem('actions_0x...')

// Clear all
localStorage.clear()
```

### Mock Wallets (Coming Soon)
For testing without real wallets, we'll add mock wallet support.

## Production Deployment

### Vercel
```bash
cd silent-verify-client
vercel
```

### Environment Variables
```
NEXT_PUBLIC_API_URL=https://your-api.example.com
NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID=your_project_id
```

### Backend API (Recommended)
Replace localStorage with API calls:
```typescript
// Instead of:
localStorage.setItem('identity_...', JSON.stringify(identity))

// Use:
await fetch('/api/agents', {
  method: 'POST',
  body: JSON.stringify(identity)
})
```

## Troubleshooting

### "Cannot connect wallet"
- Check MetaMask/Phantom is installed
- Try refreshing the page
- Check browser console for errors

### "Certificate not appearing"
- Wait a moment and refresh
- Check localStorage hasn't hit limits
- Ensure wallet is still connected

### "Dev server won't start"
- Kill existing processes: `pkill -f "yarn dev"`
- Delete `.next` folder: `rm -rf .next`
- Reinstall: `rm -rf node_modules && yarn install`

## Next Steps

1. **Customize**: Modify agent types in `CreateIdentityForm.tsx`
2. **Backend**: Implement persistent storage API
3. **Integration**: Connect to your existing agent infrastructure
4. **Testing**: Add E2E tests for wallet flows

## Resources

- [Full Documentation](./docs/AGENT_PASSPORT.md)
- [Integration Guide](../AGENT_PASSPORT_INTEGRATION.md)
- [Main README](../README.md)
- [WalletConnect Docs](https://docs.walletconnect.com/)
- [Wagmi Docs](https://wagmi.sh/)
- [Solana Wallet Adapter](https://github.com/anza-xyz/wallet-adapter)

---

Questions? Open an issue or check the docs!
