import { Component, computed, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { SignalRService } from '../services/signalr.service';
import { formatOrderId, parseUtcDate } from '../models';

interface EventTimelineItem {
  key: string;
  orderId?: string;
  badgeText: string;
  badgeClass: 'badge-amber' | 'badge-teal' | 'badge-cargo' | 'badge-neutral';
  subLabel?: string;
  description: string;
  timestamp: Date;
}

@Component({
  selector: 'app-live-console',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="panel">
      <div class="panel-head">
        <div class="panel-title-group">
          <span class="panel-icon" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M12 20h9" />
              <path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4Z" />
            </svg>
          </span>
          <h2>Eventos e idempotência</h2>
          <span class="count-pill">{{ timeline().length }}</span>
        </div>

        @if (signalR.logs().length > 0) {
          <button
            type="button"
            class="btn btn-ghost btn-sm"
            (click)="signalR.clearLogs()"
          >
            Limpar
          </button>
        }
      </div>

      <div class="feed-list">
        @for (item of timeline(); track item.key) {
          <article class="feed-card" [class.highlighted]="signalR.selectedOrderId() === item.orderId">
            <div class="feed-top">
              <div class="panel-title-group">
                <span class="badge" [ngClass]="item.badgeClass">{{ item.badgeText }}</span>
                @if (item.subLabel) {
                  <span class="mono" style="font-size: 0.72rem; color: var(--muted);">{{ item.subLabel }}</span>
                }
              </div>
              <span class="mono tabular" style="font-size: 0.72rem; color: var(--muted);">
                {{ item.timestamp | date:'HH:mm:ss' }}
              </span>
            </div>
            <p class="feed-msg">{{ item.description }}</p>
          </article>
        } @empty {
          <div class="empty-state">
            Aguardando publicação ou registro de baixa única.
          </div>
        }
      </div>
    </div>
  `
})
export class LiveConsoleComponent {
  readonly signalR = inject(SignalRService);

  readonly timeline = computed<EventTimelineItem[]>(() => {
    const items: EventTimelineItem[] = [];

    for (const log of this.signalR.logs()) {
      items.push({
        key: `log-${log.id}`,
        orderId: log.orderId,
        badgeText: this.getStageLabel(log.stage),
        badgeClass: this.getStageBadgeClass(log.stage),
        subLabel: log.routingKey,
        description: log.description,
        timestamp: log.timestamp
      });
    }

    for (const ev of this.signalR.demoStatus()?.recentProcessedEvents ?? []) {
      const ts = parseUtcDate(ev.processedAt) ?? new Date(0);
      items.push({
        key: `ev-${ev.consumerName}-${ev.eventId}`,
        orderId: ev.orderId,
        badgeText: 'Chave única',
        badgeClass: 'badge-teal',
        subLabel: ev.consumerName,
        description: `Pedido ${formatOrderId(ev.orderId)} gravado com evento ${formatOrderId(ev.eventId)}.`,
        timestamp: ts
      });
    }

    return items.sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime());
  });

  getStageLabel(stage: string): string {
    switch (stage) {
      case 'exchange': return 'Exchange';
      case 'inventory_worker': return 'Estoque';
      case 'notification_worker': return 'Notificação';
      default: return stage;
    }
  }

  private getStageBadgeClass(stage: string): 'badge-amber' | 'badge-teal' | 'badge-cargo' | 'badge-neutral' {
    switch (stage) {
      case 'exchange': return 'badge-amber';
      case 'inventory_worker': return 'badge-teal';
      case 'notification_worker': return 'badge-cargo';
      default: return 'badge-neutral';
    }
  }
}
