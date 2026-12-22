import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ToastService } from '../services/toast.service';

@Component({
  selector: 'app-toast-container',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="toast-stack" aria-live="polite" aria-atomic="false">
      @for (toast of toastService.toasts(); track toast.id) {
        <div
          class="toast-card"
          [class.success]="toast.type === 'success'"
          [class.warning]="toast.type === 'warning'"
          [class.error]="toast.type === 'error'"
          role="status"
        >
          <div style="flex: 1; min-width: 0;">
            <div class="toast-title">{{ toast.title }}</div>
            <p class="toast-body">{{ toast.message }}</p>
          </div>
          <button
            type="button"
            class="btn btn-ghost btn-sm"
            (click)="toastService.remove(toast.id)"
            aria-label="Fechar aviso"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M18 6 6 18" />
              <path d="m6 6 12 12" />
            </svg>
          </button>
        </div>
      }
    </div>
  `
})
export class ToastContainerComponent {
  readonly toastService = inject(ToastService);
}
