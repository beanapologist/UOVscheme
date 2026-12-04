'use client'

import { useState } from 'react'
import { AgentIdentity, ChainType } from '@/types/agent-passport'

interface Props {
  walletAddress: string
  chainType: ChainType
  onIdentityCreated: (identity: AgentIdentity) => void
}

export function CreateIdentityForm({ walletAddress, chainType, onIdentityCreated }: Props) {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [agentType, setAgentType] = useState('')
  const [capabilities, setCapabilities] = useState('')
  const [isCreating, setIsCreating] = useState(false)

  const generateDID = (address: string, chain: ChainType): string => {
    return `did:silentverify:${chain}:${address.toLowerCase()}`
  }

  const generatePublicKey = async (address: string): Promise<string> => {
    const encoder = new TextEncoder()
    const data = encoder.encode(address)
    const hashBuffer = await crypto.subtle.digest('SHA-256', data as BufferSource)
    const hashArray = Array.from(new Uint8Array(hashBuffer))
    return hashArray.map(b => b.toString(16).padStart(2, '0')).join('')
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setIsCreating(true)

    try {
      const publicKey = await generatePublicKey(walletAddress)
      const did = generateDID(walletAddress, chainType)

      const identity: AgentIdentity = {
        id: Date.now().toString(),
        did,
        walletAddress,
        chainType,
        publicKey,
        createdAt: new Date().toISOString(),
        metadata: {
          name: name || undefined,
          description: description || undefined,
          agentType: agentType || undefined,
          capabilities: capabilities ? capabilities.split(',').map(c => c.trim()) : undefined,
        }
      }

      onIdentityCreated(identity)
    } catch (error) {
      console.error('Failed to create identity:', error)
      alert('Failed to create identity. Please try again.')
    } finally {
      setIsCreating(false)
    }
  }

  return (
    <div className="bg-white dark:bg-gray-800 rounded-lg shadow-lg p-8">
      <h2 className="text-2xl font-bold mb-6 text-gray-900 dark:text-white">
        Create Agent Identity
      </h2>

      <form onSubmit={handleSubmit} className="space-y-6">
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
            Agent Name (Optional)
          </label>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g., Trading Bot Alpha"
            className="w-full px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-blue-500 dark:bg-gray-700 dark:text-white"
          />
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
            Description (Optional)
          </label>
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Describe your agent's purpose..."
            rows={3}
            className="w-full px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-blue-500 dark:bg-gray-700 dark:text-white"
          />
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
            Agent Type (Optional)
          </label>
          <select
            value={agentType}
            onChange={(e) => setAgentType(e.target.value)}
            className="w-full px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-blue-500 dark:bg-gray-700 dark:text-white"
          >
            <option value="">Select type...</option>
            <option value="trading">Trading Agent</option>
            <option value="governance">Governance Agent</option>
            <option value="analytics">Analytics Agent</option>
            <option value="automation">Automation Agent</option>
            <option value="security">Security Agent</option>
            <option value="other">Other</option>
          </select>
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
            Capabilities (Optional, comma-separated)
          </label>
          <input
            type="text"
            value={capabilities}
            onChange={(e) => setCapabilities(e.target.value)}
            placeholder="e.g., DeFi trading, NFT analysis, DAO voting"
            className="w-full px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-blue-500 dark:bg-gray-700 dark:text-white"
          />
        </div>

        <div className="bg-blue-50 dark:bg-blue-900/20 rounded-lg p-4">
          <p className="text-sm text-gray-700 dark:text-gray-300">
            <strong>Your Agent DID:</strong>
          </p>
          <p className="font-mono text-sm break-all text-blue-600 dark:text-blue-400 mt-1">
            {generateDID(walletAddress, chainType)}
          </p>
        </div>

        <button
          type="submit"
          disabled={isCreating}
          className="w-full py-3 px-6 bg-gradient-to-r from-blue-600 to-purple-600 text-white rounded-lg hover:from-blue-700 hover:to-purple-700 transition-colors font-semibold disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {isCreating ? 'Creating Identity...' : 'Create Agent Identity'}
        </button>
      </form>
    </div>
  )
}
