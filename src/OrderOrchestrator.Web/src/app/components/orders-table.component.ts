import { Component, OnInit, computed, effect, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../services/api.service';
import { SignalRService } from '../services/signalr.service';
import { Order, OrderStatus, formatCurrencyBRL, formatOrderId, parseUtcDate } from '../models';

@Component({
  selector: 'app-orders-table',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="panel">
      <div class="panel-head">
        <div class="panel-title-group">
          <span class="panel-icon" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2" />
              <rect x="9" y="3" width="6" height="4" rx="1" />
              <path d="M9 12h6" />
              <path d="M9 16h4" />
            </svg>
          </span>
          <h2>Pedidos registrados</h2>
          <span class="count-pill">{{ filteredOrders().length }}</span>
        </div>

        <div class="table-tools">
          <input
            type="search"
            class="search-input"
            aria-label="Filtrar pedidos por identificador ou cliente"
            placeholder="Consultar por ID ou cliente"
            [ngModel]="searchTerm()"
            (ngModelChange)="searchTerm.set($event)"
          />
          <button
            type="button"
            class="btn btn-ghost btn-sm"
            (click)="loadOrders()"
            title="Recarregar pedidos"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" />
              <path d="M21 3v5h-5" />
              <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" />
              <path d="M8 16H3v5" />
            </svg>
          </button>
        </div>
      </div>

      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr>
              <th>Pedido</th>
              <th>Cliente</th>
              <th>Produto</th>
              <th style="text-align: center;">Qtd</th>
              <th>Total</th>
              <th>Situação</th>
              <th style="text-align: right;">Horário</th>
            </tr>
          </thead>
          <tbody>
            @for (order of filteredOrders(); track order.id) {
              <tr
                (click)="selectOrder(order)"
                [class.selected]="signalR.selectedOrderId() === order.id"
              >
                <td class="mono cell-nowrap" style="color: var(--ink-soft);" [title]="order.id">
                  {{ formatId(order.id) }}
                </td>
                <td style="font-weight: 600;">{{ order.customerName }}</td>
                <td class="mono cell-nowrap" style="color: var(--ink-soft);">{{ order.productId }}</td>
                <td class="tabular cell-nowrap" style="text-align: center; font-weight: 600;">{{ order.quantity }}</td>
                <td class="mono tabular cell-nowrap">{{ formatBRL(order.totalAmount) }}</td>
                <td>
                  <span class="badge" [ngClass]="getStatusBadgeClass(order.status, order.id)">
                    {{ getStatusLabel(order.status, order.id) }}
                  </span>
                  @if (order.lastProcessingError) {
                    <div class="error-note" [title]="order.lastProcessingError">
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <circle cx="12" cy="12" r="10" />
                        <path d="M12 8v4" />
                        <path d="M12 16h.01" />
                      </svg>
                      <span>{{ order.lastProcessingError }}</span>
                    </div>
                  }
                </td>
                <td class="tabular cell-nowrap" style="text-align: right; color: var(--muted);">
                  {{ asDate(order.createdAt) | date:'dd/MM HH:mm' }}
                </td>
              </tr>
            } @empty {
              <tr>
                <td colspan="7">
                  <div class="empty-state">
                    {{ searchTerm().trim() ? 'Nenhum pedido encontrado para este filtro.' : 'Nenhum pedido registrado.' }}
                  </div>
                </td>
              </tr>
            }
          </tbody>
        </table>
      </div>

      @if (selectedOrder(); as selected) {
        <div class="selected-detail">
          <div style="display: flex; flex-direction: column; gap: 0.2rem; min-width: 0;">
            <span class="mono" style="font-weight: 600; color: var(--ink); overflow-wrap: anywhere;">
              ID completo: {{ selected.id }}
            </span>
            <span style="color: var(--ink-soft);">
              Tentativas: <strong class="tabular">{{ selected.processingAttempts ?? 0 }}</strong>
              @if (selected.lastProcessingError) {
                · {{ selected.lastProcessingError }}
              }
            </span>
          </div>
          <button type="button" class="btn btn-sm" (click)="signalR.selectOrder(null)">
            Limpar seleção
          </button>
        </div>
      }
    </div>
  `
})
export class OrdersTableComponent implements OnInit {
  private readonly api = inject(ApiService);
  readonly signalR = inject(SignalRService);

  readonly orders = signal<Order[]>([]);
  readonly searchTerm = signal<string>('');

  readonly filteredOrders = computed(() => {
    const query = this.searchTerm().trim().toLowerCase();
    const list = this.orders();
    if (!query) return list;
    return list.filter(order =>
      order.id.toLowerCase().includes(query) ||
      order.customerName.toLowerCase().includes(query) ||
      order.productId.toLowerCase().includes(query)
    );
  });

  readonly selectedOrder = computed(() => {
    const selectedId = this.signalR.selectedOrderId();
    if (!selectedId) return null;
    return this.orders().find(o => o.id === selectedId) ?? null;
  });

  constructor() {
    effect(() => {
      this.signalR.orderEventTrigger();
      this.loadOrders();
    });
  }

  ngOnInit(): void {
    this.loadOrders();
  }

  loadOrders(): void {
    this.api.getOrders().subscribe({
      next: (data) => {
        const sorted = [...data].sort((a, b) => (parseUtcDate(b.createdAt)?.getTime() ?? 0) - (parseUtcDate(a.createdAt)?.getTime() ?? 0));
        this.orders.set(sorted);
        this.signalR.reconcileOrders(sorted);
        if (!this.signalR.selectedOrderId() && sorted.length > 0) {
          this.signalR.selectOrder(sorted[0].id);
        }
      },
      error: (e) => console.error('Erro ao buscar pedidos:', e)
    });
  }

  selectOrder(order: Order): void {
    const current = this.signalR.selectedOrderId();
    this.signalR.selectOrder(current === order.id ? null : order.id);
  }

  formatId(id: string): string {
    return formatOrderId(id);
  }

  asDate(value?: string): Date | string {
    return parseUtcDate(value) ?? value ?? '';
  }

  formatBRL(value: number): string {
    return formatCurrencyBRL(value);
  }

  getStatusLabel(status: number | string, orderId?: string): string {
    if (orderId && this.signalR.isOrderPending(orderId)) {
      return 'Pendente (na fila)';
    }
    const s = String(status).toLowerCase();
    if (status === OrderStatus.Pending || s === 'pending') return 'Pendente (na fila)';
    if (status === OrderStatus.Processed || s === 'processed') return 'Processado';
    if (status === OrderStatus.Failed || s === 'failed') return 'Falha (Estoque)';
    return String(status);
  }

  getStatusBadgeClass(status: number | string, orderId?: string): string {
    if (orderId && this.signalR.isOrderPending(orderId)) {
      return 'badge-amber';
    }
    const s = String(status).toLowerCase();
    if (status === OrderStatus.Pending || s === 'pending') return 'badge-amber';
    if (status === OrderStatus.Processed || s === 'processed') return 'badge-teal';
    if (status === OrderStatus.Failed || s === 'failed') return 'badge-crimson';
    return 'badge-neutral';
  }
}
