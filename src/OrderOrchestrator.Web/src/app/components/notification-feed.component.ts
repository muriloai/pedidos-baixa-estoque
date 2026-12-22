import { Component, OnInit, inject, signal, effect } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ApiService } from '../services/api.service';
import { SignalRService } from '../services/signalr.service';
import { NotificationLog, formatOrderId, parseUtcDate } from '../models';

@Component({
  selector: 'app-notification-feed',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="panel">
      <div class="panel-head">
        <div class="panel-title-group">
          <span class="panel-icon" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
              <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
            </svg>
          </span>
          <h2>Notificações</h2>
          <span class="count-pill">{{ notifications().length }}</span>
        </div>

        <button
          type="button"
          class="btn btn-ghost btn-sm"
          (click)="loadNotifications()"
          title="Recarregar notificações"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" />
            <path d="M21 3v5h-5" />
            <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" />
            <path d="M8 16H3v5" />
          </svg>
        </button>
      </div>

      <div class="feed-list">
        @for (item of notifications(); track item.id) {
          <article class="feed-card" [class.highlighted]="signalR.selectedOrderId() === item.orderId">
            <div class="feed-top">
              <strong style="color: var(--ink);">{{ item.customerName }}</strong>
              <span class="mono tabular" style="font-size: 0.72rem; color: var(--muted);">
                {{ asDate(item.sentAt) | date:'HH:mm:ss' }}
              </span>
            </div>
            <p class="feed-msg">{{ item.message }}</p>
            <div class="feed-foot">
              <span class="mono" [title]="item.orderId">Pedido: {{ formatId(item.orderId) }}</span>
            </div>
          </article>
        } @empty {
          <div class="empty-state">
            Nenhuma notificação registrada até o momento.
          </div>
        }
      </div>
    </div>
  `
})
export class NotificationFeedComponent implements OnInit {
  private readonly api = inject(ApiService);
  readonly signalR = inject(SignalRService);

  readonly notifications = signal<NotificationLog[]>([]);

  constructor() {
    effect(() => {
      this.signalR.notificationEventTrigger();
      this.loadNotifications();
    });
  }

  ngOnInit(): void {
    this.loadNotifications();
  }

  formatId(id: string): string {
    return formatOrderId(id);
  }

  asDate(value?: string): Date | string {
    return parseUtcDate(value) ?? value ?? '';
  }

  loadNotifications(): void {
    this.api.getNotifications().subscribe({
      next: (data) => {
        const sorted = [...data].sort((a, b) => (parseUtcDate(b.sentAt)?.getTime() ?? 0) - (parseUtcDate(a.sentAt)?.getTime() ?? 0));
        this.notifications.set(sorted);
      },
      error: (e) => console.error('Erro ao buscar notificações:', e)
    });
  }
}
