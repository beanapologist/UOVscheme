'use client'

import { useAccount } from 'wagmi'
import { useWallet } from '@solana/wallet-adapter-react'
import { useState, useEffect } from 'react'
import { AgentIdentity, AgentCertificate, AgentAction } from '@/types/agent-passport'
import { CreateIdentityForm } from './CreateIdentityForm'
import { IdentityCard } from './IdentityCard'
import { CertificatesList } from './CertificatesList'
import { ActionTimeline } from './ActionTimeline'

export function PassportDashboard() {
  const { address: ethAddress, isConnected: isEthConnected } = useAccount()
  const { publicKey: solPublicKey, connected: isSolConnected } = useWallet()
  
  const [identity, setIdentity] = useState<AgentIdentity | null>(null)
  const [certificates, setCertificates] = useState<AgentCertificate[]>([])
  const [actions, setActions] = useState<AgentAction[]>([])
  const [loading, setLoading] = useState(false)

  const isConnected = isEthConnected || isSolConnected
  const walletAddress = ethAddress || solPublicKey?.toBase58()
  const chainType = isEthConnected ? 'ethereum' : isSolConnected ? 'solana' : undefined

  useEffect(() => {
    if (walletAddress && chainType) {
      loadIdentity()
    }
  }, [walletAddress, chainType])

  const loadIdentity = async () => {
    setLoading(true)
    try {
      const storedIdentity = localStorage.getItem(`identity_${walletAddress}`)
      if (storedIdentity) {
        setIdentity(JSON.parse(storedIdentity))
      }

      const storedCertificates = localStorage.getItem(`certificates_${walletAddress}`)
      if (storedCertificates) {
        setCertificates(JSON.parse(storedCertificates))
      }

      const storedActions = localStorage.getItem(`actions_${walletAddress}`)
      if (storedActions) {
        setActions(JSON.parse(storedActions))
      }
    } catch (error) {
      console.error('Failed to load identity:', error)
    } finally {
      setLoading(false)
    }
  }

  const handleIdentityCreated = (newIdentity: AgentIdentity) => {
    setIdentity(newIdentity)
    localStorage.setItem(`identity_${walletAddress}`, JSON.stringify(newIdentity))
    
    const action: AgentAction = {
      id: Date.now().toString(),
      agentDid: newIdentity.did,
      actionType: 'identity_created',
      timestamp: new Date().toISOString(),
      metadata: {
        chainType: newIdentity.chainType,
        walletAddress: newIdentity.walletAddress,
      }
    }
    
    const updatedActions = [action, ...actions]
    setActions(updatedActions)
    localStorage.setItem(`actions_${walletAddress}`, JSON.stringify(updatedActions))
  }

  const handleCertificateIssued = (certificate: AgentCertificate) => {
    const updatedCertificates = [certificate, ...certificates]
    setCertificates(updatedCertificates)
    localStorage.setItem(`certificates_${walletAddress}`, JSON.stringify(updatedCertificates))
    
    const action: AgentAction = {
      id: Date.now().toString(),
      agentDid: certificate.agentDid,
      actionType: 'certificate_issued',
      timestamp: new Date().toISOString(),
      certificateId: certificate.id,
      metadata: {
        message: certificate.certificateData.metadata.message,
      }
    }
    
    const updatedActions = [action, ...actions]
    setActions(updatedActions)
    localStorage.setItem(`actions_${walletAddress}`, JSON.stringify(updatedActions))
  }

  if (!isConnected) {
    return (
      <div className="text-center py-12">
        <p className="text-gray-600 dark:text-gray-400">
          Connect your wallet above to access your agent passport
        </p>
      </div>
    )
  }

  if (loading) {
    return (
      <div className="text-center py-12">
        <p className="text-gray-600 dark:text-gray-400">Loading your passport...</p>
      </div>
    )
  }

  if (!identity) {
    return (
      <CreateIdentityForm
        walletAddress={walletAddress!}
        chainType={chainType!}
        onIdentityCreated={handleIdentityCreated}
      />
    )
  }

  return (
    <div className="space-y-8">
      <IdentityCard identity={identity} />
      
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
        <CertificatesList 
          certificates={certificates}
          identity={identity}
          onCertificateIssued={handleCertificateIssued}
        />
        
        <ActionTimeline actions={actions} />
      </div>

      <div className="bg-gradient-to-r from-blue-50 to-purple-50 dark:from-blue-900/20 dark:to-purple-900/20 rounded-lg p-6">
        <h3 className="text-lg font-semibold mb-3 text-gray-900 dark:text-white">
          Paper Trail Summary
        </h3>
        <div className="grid grid-cols-3 gap-4">
          <div className="text-center">
            <p className="text-3xl font-bold text-blue-600 dark:text-blue-400">
              {certificates.length}
            </p>
            <p className="text-sm text-gray-600 dark:text-gray-400">Certificates</p>
          </div>
          <div className="text-center">
            <p className="text-3xl font-bold text-purple-600 dark:text-purple-400">
              {actions.length}
            </p>
            <p className="text-sm text-gray-600 dark:text-gray-400">Actions</p>
          </div>
          <div className="text-center">
            <p className="text-3xl font-bold text-green-600 dark:text-green-400">
              {certificates.filter(c => c.status === 'active').length}
            </p>
            <p className="text-sm text-gray-600 dark:text-gray-400">Active</p>
          </div>
        </div>
      </div>
    </div>
  )
}
