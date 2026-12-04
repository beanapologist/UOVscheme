'use client'

import { AgentIdentity } from '@/types/agent-passport'

interface Props {
  identity: AgentIdentity
}

export function IdentityCard({ identity }: Props) {
  const chainIcons = {
    ethereum: '⟠',
    solana: '◎',
    cosmos: '⚛',
    xrpl: '✕'
  }

  const formatDate = (dateString: string) => {
    return new Date(dateString).toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    })
  }

  return (
    <div className="bg-gradient-to-br from-blue-600 via-purple-600 to-pink-600 rounded-lg shadow-xl p-1">
      <div className="bg-white dark:bg-gray-800 rounded-lg p-6">
        <div className="flex items-start justify-between mb-4">
          <div>
            <h2 className="text-2xl font-bold text-gray-900 dark:text-white mb-1">
              {identity.metadata.name || 'Anonymous Agent'}
            </h2>
            <p className="text-sm text-gray-600 dark:text-gray-400">
              {identity.metadata.agentType && (
                <span className="inline-block bg-blue-100 dark:bg-blue-900/30 text-blue-800 dark:text-blue-300 px-2 py-1 rounded text-xs font-semibold mr-2">
                  {identity.metadata.agentType}
                </span>
              )}
              Created {formatDate(identity.createdAt)}
            </p>
          </div>
          <div className="text-4xl">
            {chainIcons[identity.chainType]}
          </div>
        </div>

        {identity.metadata.description && (
          <p className="text-gray-700 dark:text-gray-300 mb-4">
            {identity.metadata.description}
          </p>
        )}

        <div className="space-y-3 mb-4">
          <div>
            <p className="text-xs font-semibold text-gray-500 dark:text-gray-400 mb-1">
              DECENTRALIZED IDENTIFIER (DID)
            </p>
            <p className="font-mono text-sm text-gray-900 dark:text-white break-all bg-gray-50 dark:bg-gray-700 p-2 rounded">
              {identity.did}
            </p>
          </div>

          <div>
            <p className="text-xs font-semibold text-gray-500 dark:text-gray-400 mb-1">
              WALLET ADDRESS
            </p>
            <p className="font-mono text-sm text-gray-900 dark:text-white break-all bg-gray-50 dark:bg-gray-700 p-2 rounded">
              {identity.walletAddress}
            </p>
          </div>

          <div>
            <p className="text-xs font-semibold text-gray-500 dark:text-gray-400 mb-1">
              PUBLIC KEY FINGERPRINT
            </p>
            <p className="font-mono text-xs text-gray-900 dark:text-white break-all bg-gray-50 dark:bg-gray-700 p-2 rounded">
              {identity.publicKey}
            </p>
          </div>
        </div>

        {identity.metadata.capabilities && identity.metadata.capabilities.length > 0 && (
          <div>
            <p className="text-xs font-semibold text-gray-500 dark:text-gray-400 mb-2">
              CAPABILITIES
            </p>
            <div className="flex flex-wrap gap-2">
              {identity.metadata.capabilities.map((capability, index) => (
                <span
                  key={index}
                  className="bg-purple-100 dark:bg-purple-900/30 text-purple-800 dark:text-purple-300 px-3 py-1 rounded-full text-xs font-medium"
                >
                  {capability}
                </span>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
