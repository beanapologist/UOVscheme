export type ChainType = 'ethereum' | 'solana' | 'cosmos' | 'xrpl'

export interface AgentIdentity {
  id: string
  did: string
  walletAddress: string
  chainType: ChainType
  publicKey: string
  createdAt: string
  metadata: {
    name?: string
    description?: string
    agentType?: string
    capabilities?: string[]
  }
}

export interface AgentCertificate {
  id: string
  agentDid: string
  certificateData: {
    schema_version: string
    q: number
    o: number
    v: number
    digest_y: number[]
    sigma: number[]
    pubkey_fp: string
    metadata: {
      message?: string
      timestamp?: string
      chain_state?: any
      [key: string]: any
    }
  }
  issuer: string
  issuedAt: string
  expiresAt?: string
  status: 'active' | 'revoked' | 'expired'
}

export interface AgentAction {
  id: string
  agentDid: string
  actionType: string
  timestamp: string
  certificateId?: string
  chainState?: {
    chainType: ChainType
    blockNumber?: number
    blockHash?: string
    stateRoot?: string
    slot?: number
    commitment?: string
  }
  metadata: Record<string, any>
}

export interface AgentPassport {
  identity: AgentIdentity
  certificates: AgentCertificate[]
  actions: AgentAction[]
  paperTrail: {
    totalActions: number
    totalCertificates: number
    firstAction?: string
    lastAction?: string
  }
}
