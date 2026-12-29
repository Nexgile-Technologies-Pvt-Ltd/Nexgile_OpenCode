/** What a tool was asked and what it said, behind its line in an answer. */
import { ProgramSeen } from '../../inbox/pages/ProgramSeen.tsx'
import { Values } from '../../inbox/pages/Values.tsx'
import type { Times } from '../../runs/times.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { visible } from '../../ui/outside.ts'
import { Waiting } from '../../ui/Page.tsx'

/** What an agent has read with the access of the company is not for everybody who talks with it. */
export function BehindTool({ area, conversation, id, times }: { area: string; conversation: string; id: string; times: Times }) {
  const { t } = useTexts()
  const { data, error, isLost } = useAnswer('conversations.tool', { params: { area, conversation, tool: id } })
  if (error) return <ErrorNotice error={error} />
  if (!data) return <Waiting isLost={isLost} />
  if (data.tool.kind === 'code')
    return <div className="mt-2">{data.values === 'shown' ? <ProgramSeen question={data.question} data={data.data} /> : <p className="text-secondary">{t(`chat.tool.values.${data.values}`)}</p>}</div>
  const isAction = data.tool.kind === 'action'
  return (
    <div className="mt-2 space-y-3">
      {data.question !== null && (
        <div>
          <p className="font-medium">{t(isAction ? 'chat.tool.with' : 'chat.tool.asked')}</p>
          <Values value={data.question} fields={data.questionFields} times={times} />
        </div>
      )}
      {data.documents.length > 0 && (
        <div>
          <p className="font-medium">{t('chat.tool.documents')}</p>
          <ul className="space-y-1">
            {data.documents.map((one, index) => (
              <li key={index} className="break-words">
                <Document title={one.title} address={one.address} />
                <span className="text-secondary">
                  {one.changedAt !== null && ` · ${t('chat.tool.changed', { at: times.asOf(one.changedAt) })}`}
                  {!one.isUsed && ` · ${t('chat.tool.notUsed')}`}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div>
        <p className="font-medium">{t('chat.tool.said')}</p>
        {data.values === 'shown' ? <Values value={data.data} fields={data.fields} times={times} /> : <p className="text-secondary">{t(`chat.tool.values.${data.values}`)}</p>}
      </div>
    </div>
  )
}

function Document({ title, address }: { title: string; address: string }) {
  if (!/^https?:\/\//.test(address)) return <bdi>{visible(title)}</bdi>
  return (
    <a href={address} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
      <bdi>{visible(title)}</bdi>
    </a>
  )
}
