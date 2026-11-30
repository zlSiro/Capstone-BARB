import { DatePipe } from '@angular/common';
import { Component, computed, input, output } from '@angular/core';

import { WorkOrder } from '../../../../core/models';
import { ModalComponent } from '../../../../shared/components/ui/modal/modal.component';
import { priorityMeta, roleLabel, tipoLabel } from '../../utils/work-order-labels';
import { OtPhotoComponent } from '../ot-photo/ot-photo.component';
import { OtStatusBadgeComponent } from '../ot-status-badge/ot-status-badge.component';
import { OtStatusSelectComponent, StatusChangeRequest } from '../ot-status-select/ot-status-select.component';

import { TranslatePipe } from '../../../../core/i18n/translate.pipe';
/** Detalle de una OT: datos clave, cambio de estado y línea de tiempo de la auditoría. */
@Component({
  selector: 'app-ot-detail-sheet',
  imports: [DatePipe, ModalComponent, OtPhotoComponent, OtStatusBadgeComponent, OtStatusSelectComponent, TranslatePipe],
  template: `
    <app-modal
      size="lg"
      [title]="order().numero_ot"
      [subtitle]="order().title"
      [badge]="order().numero_aviso ?? null"
      [badgeLabel]="'ot.reporte_de_falla_de' | translate"
      (closed)="closed.emit()">
      <div class="flex flex-col gap-6 text-tinta" data-testid="sheet-detalle-ot">
        <dl class="grid grid-cols-1 gap-x-6 gap-y-4 text-sm sm:grid-cols-2">
          <div>
            <dt class="text-sm text-tinta-suave">{{ 'ot.estado' | translate }}</dt>
            <dd class="mt-1"><app-ot-status-select [order]="order()" (changeRequested)="changeRequested.emit($event)" /></dd>
          </div>
          <div>
            <dt class="text-sm text-tinta-suave">{{ 'ot.prioridad' | translate }}</dt>
            <dd class="mt-1">
              <span class="rounded-full px-2.5 py-1 text-sm font-medium" [class]="priority().badge">{{ priority().label }}</span>
            </dd>
          </div>
          <div>
            <dt class="text-sm text-tinta-suave">{{ 'ot.maquina' | translate }}</dt>
            <dd class="mt-1">{{ order().machine_name }}</dd>
          </div>
          <div>
            <dt class="text-sm text-tinta-suave">{{ 'ot.planta_disciplina' | translate }}</dt>
            <dd class="mt-1">{{ order().plant_name || '—' }} · {{ order().discipline_name || '—' }}</dd>
          </div>
          <div>
            <dt class="text-sm text-tinta-suave">{{ 'ot.tecnico_asignado' | translate }}</dt>
            <dd class="mt-1">{{ order().tecnico_nombre || ('ot.sin_asignar' | translate) }}</dd>
          </div>
          <div>
            <dt class="text-sm text-tinta-suave">{{ 'ot.tipo_de_mantenimiento' | translate }}</dt>
            <dd class="mt-1">{{ tipo() }}</dd>
          </div>
          <div>
            <dt class="text-sm text-tinta-suave">{{ 'ot.creada' | translate }}</dt>
            <dd class="mt-1">{{ order().created_at | date: 'dd/MM/yyyy HH:mm' }}</dd>
          </div>
          <div>
            <dt class="text-sm text-tinta-suave">{{ 'ot.inicio_cierre' | translate }}</dt>
            <dd class="mt-1">
              {{ order().fecha_inicio ? (order().fecha_inicio | date: 'dd/MM/yyyy HH:mm') : ('ot.aun_no_inicia' | translate) }}
              ·
              {{ order().fecha_cierre ? (order().fecha_cierre | date: 'dd/MM/yyyy HH:mm') : ('ot.abierta' | translate) }}
            </dd>
          </div>
          <div class="sm:col-span-2">
            <dt class="text-sm text-tinta-suave">{{ 'ot.descripcion_del_problema' | translate }}</dt>
            <dd class="mt-1 whitespace-pre-line">{{ order().description || ('ot.sin_descripcion' | translate) }}</dd>
          </div>
        </dl>

        @if (order().photos?.length) {
          <section aria-labelledby="ot-photos-title" data-testid="ot-fotos-seccion">
            <h3 id="ot-photos-title" class="mb-3 text-sm font-semibold text-tinta">
              {{ 'ot.evidencia_fotografica' | translate }}
            </h3>
            <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
              @for (photo of order().photos; track photo.id) {
                <app-ot-photo [numeroOt]="order().numero_ot" [photo]="photo" />
              }
            </div>
          </section>
        }

        <section aria-labelledby="ot-history-title">
          <h3 id="ot-history-title" class="mb-3 text-sm font-semibold text-tinta">{{ 'ot.historial_de_estados' | translate }}</h3>
          @if (!order().status_history) {
            <p class="text-sm text-tinta-suave" role="status">{{ 'ot.cargando_historial' | translate }}</p>
          } @else if (!order().status_history!.length) {
            <p class="text-sm text-tinta-suave">{{ 'ot.aun_no_hay_cambios' | translate }}</p>
          } @else {
            <ol class="flex flex-col gap-3 border-l border-borde pl-4">
              @for (h of order().status_history; track h.id) {
                <li class="text-sm">
                  <p class="flex flex-wrap items-center gap-2">
                    <app-ot-status-badge [estado]="h.from_status ?? 'pending'" />
                    <span aria-hidden="true">→</span>
                    <span class="sr-only">{{ 'ot.cambio_a' | translate }}</span>
                    <app-ot-status-badge [estado]="h.to_status" />
                  </p>
                  <p class="mt-1 text-sm text-tinta-suave">
                    {{ h.user_name || ('ot.usuario_desconocido' | translate) }}@if (h.user_role) { ({{ role(h.user_role) }}) } ·
                    {{ h.changed_at | date: 'dd/MM/yyyy HH:mm' }}
                  </p>
                  @if (h.comment) {
                    <p class="mt-1 text-tinta">“{{ h.comment }}”</p>
                  }
                </li>
              }
            </ol>
          }
        </section>
      </div>
    </app-modal>
  `,
})
export class OtDetailSheetComponent {
  readonly order = input.required<WorkOrder>();
  readonly closed = output<void>();
  readonly changeRequested = output<StatusChangeRequest>();

  protected readonly priority = computed(() => priorityMeta(this.order().priority));
  protected readonly tipo = computed(() => tipoLabel(this.order().tipo));
  protected readonly role = roleLabel;
}
