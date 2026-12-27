import type { ReactNode } from 'react';
import type { ChatMessage } from '../types';

function renderContent(content: string) {
  const parts = content.split(/(https?:\/\/[^\s]+)/g);
  return parts.map((part, index) =>
    /^https?:\/\//.test(part) ? (
      <a key={index} href={part} target="_blank" rel="noopener noreferrer">
        {part}
      </a>
    ) : (
      part
    ),
  );
}

type MessageBubbleProps = {
  message: ChatMessage;
  actions?: ReactNode;
};

export function MessageBubble({ message, actions }: MessageBubbleProps) {
  const isUser = message.role === 'user';

  return (
    <article
      className={[
        'message',
        isUser ? 'message-user' : 'message-assistant',
        message.failed ? 'message-failed' : '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {!isUser && (
        <div className="msg-avatar" aria-hidden="true">
          <span>J</span>
        </div>
      )}
      <div className="msg-body">
        <div className="msg-meta">
          <span className="msg-author">{isUser ? 'You' : 'Jarvis'}</span>
          <span>{message.time}</span>
          {message.failed && <span className="msg-failed-tag">Link error</span>}
        </div>
        <div className="msg-bubble">
          {message.pending && !message.content ? (
            <span className="typing" aria-label="Jarvis is thinking">
              <i />
              <i />
              <i />
            </span>
          ) : (
            <>
              {renderContent(message.content)}
              {message.pending && <span className="stream-caret" aria-hidden="true" />}
            </>
          )}
        </div>
        {actions && <div className="msg-actions">{actions}</div>}
      </div>
    </article>
  );
}
