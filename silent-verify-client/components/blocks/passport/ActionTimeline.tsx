'use client'

import { AgentAction } from '@/types/agent-passport'

interface Props {
  actions: AgentAction[]
}

export function ActionTimeline({ actions }: Props) {
  const getActionIcon = (actionType: string) => {
    switch (actionType) {
      case 'identity_created':
        return '👤'
      case 'certificate_issued':
        return '📜'
      case 'chain_state_verified':
        return '🔗'
      case 'transaction_executed':
        return '💸'
      default:
        return '📌'
    }
  }

  const getActionColor = (actionType: string) => {
    switch (actionType) {
      case 'identity_created':
        return 'bg-blue-100 dark:bg-blue-900/30 text-blue-800 dark:text-blue-300'
      case 'certificate_issued':
        return 'bg-purple-100 dark:bg-purple-900/30 text-purple-800 dark:text-purple-300'
      case 'chain_state_verified':
        return 'bg-green-100 dark:bg-green-900/30 text-green-800 dark:text-green-300'
      case 'transaction_executed':
        return 'bg-yellow-100 dark:bg-yellow-900/30 text-yellow-800 dark:text-yellow-300'
      default:
        return 'bg-gray-100 dark:bg-gray-700 text-gray-800 dark:text-gray-300'
    }
  }

  const formatActionType = (actionType: string) => {
    return actionType
      .split('_')
      .map(word => word.charAt(0).toUpperCase() + word.slice(1))
      .join(' ')
  }

  return (
    <div className="bg-white dark:bg-gray-800 rounded-lg shadow-lg p-6">
      <h3 className="text-xl font-bold mb-4 text-gray-900 dark:text-white">
        Action Timeline
      </h3>

      <div className="space-y-4 max-h-96 overflow-y-auto">
        {actions.length === 0 ? (
          <p className="text-center text-gray-500 dark:text-gray-400 py-8">
            No actions recorded yet
          </p>
        ) : (
          actions.map((action, index) => (
            <div key={action.id} className="flex gap-4">
              <div className="flex flex-col items-center">
                <div className={`w-10 h-10 rounded-full flex items-center justify-center ${getActionColor(action.actionType)}`}>
                  <span className="text-lg">{getActionIcon(action.actionType)}</span>
                </div>
                {index < actions.length - 1 && (
                  <div className="w-0.5 h-full bg-gray-200 dark:bg-gray-700 mt-2" />
                )}
              </div>

              <div className="flex-1 pb-4">
                <div className="flex items-start justify-between mb-1">
                  <p className="font-semibold text-gray-900 dark:text-white">
                    {formatActionType(action.actionType)}
                  </p>
                  <span className="text-xs text-gray-500 dark:text-gray-400">
                    {new Date(action.timestamp).toLocaleTimeString()}
                  </span>
                </div>

                <p className="text-sm text-gray-600 dark:text-gray-400">
                  {new Date(action.timestamp).toLocaleDateString()}
                </p>

                {action.certificateId && (
                  <p className="text-xs font-mono text-gray-500 dark:text-gray-500 mt-1">
                    Cert: {action.certificateId}
                  </p>
                )}

                {action.chainState && (
                  <div className="mt-2 text-xs bg-gray-50 dark:bg-gray-700 p-2 rounded">
                    <p className="text-gray-700 dark:text-gray-300">
                      <strong>Chain:</strong> {action.chainState.chainType}
                    </p>
                    {action.chainState.blockNumber && (
                      <p className="text-gray-700 dark:text-gray-300">
                        <strong>Block:</strong> {action.chainState.blockNumber}
                      </p>
                    )}
                  </div>
                )}

                {Object.keys(action.metadata).length > 0 && (
                  <div className="mt-2 text-xs text-gray-600 dark:text-gray-400">
                    {Object.entries(action.metadata).map(([key, value]) => (
                      <p key={key}>
                        <strong>{key}:</strong> {String(value)}
                      </p>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  )
}
