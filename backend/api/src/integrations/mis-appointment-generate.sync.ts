import { BadRequestException, Logger } from '@nestjs/common';
import type { Model } from 'mongoose';
import type { AppointmentDocument } from '../appointments/schemas/appointment.schema';
import { MisAuthService } from './mis-auth.service';
import { resolveMisGenerateCatalog } from './mis-generate-service-catalog';

/** აპი პასუხს 30 წამს ელოდება — MIS-ს ამაზე ნაკლებს ვაძლევთ */
export const MIS_BOOKING_WAIT_MS = 20_000;

export type MisAttachGenerateContext = {
  /** null — MIS-მა პაციენტი არ მიიღო; ჯავშანი მაინც რჩება */
  ensurePatient: () => Promise<string | null>;
  doctorPersonalId: string;
  /** MIS GenerateService: `YYYY-MM-DDTHH:mm:ss+04:00` */
  serviceDate: string;
  /** კლინიკის Ambulatory base URL (ექიმის კლინიკიდან) */
  ambulatoryBaseUrl?: string;
  clinicCatalog?: { misServiceIdHomeVisit?: string; misServiceIdVideo?: string; misServiceIdVideoFollowUp?: string; misContractId?: string };
};

type MisAttachResult =
  | { status: 'ok'; serviceId: string }
  | { status: 'no-patient' }
  | { status: 'failed' };

/**
 * პაციენტის ჯავშნის შექმნისას (POST შემდეგ):
 * 1) AddOrUpdatePatientByPersonalID (თუ MIS ID ჯერ არ გვაქვს).
 * 2) HIS POST …/Services/GenerateService — დაბრუნებული instance serviceId ინახება Appointment-ზე (`misGeneratedServiceId`).
 * PrintForm GET …/PrintForm/GetFormsByServiceID — არა აქ; ყოველთვის GET /appointments/:id/mis-print-forms
 *    (HIS პირდაპირ, Mongo-ში ფორმები არ ინახება).
 *
 * MIS-ს `waitMs` ველოდებით:
 * - ამ დროში წარუმატებელი GenerateService → appointment იშლება და შეცდომა ბრუნდება;
 * - ვერ მოასწრო → ჯავშანი დადასტურებულია, MIS ფონურად სრულდება; დაგვიანებული
 *   წარუმატებლობა ჯავშანს აღარ შლის, მხოლოდ ლოგში იწერება.
 * თუ MIS-მა პაციენტი არ მიიღო, GenerateService არ იგზავნება და ჯავშანი რჩება.
 */
export async function misAttachGeneratedServiceId(
  misAuthService: MisAuthService,
  appointmentModel: Model<AppointmentDocument>,
  appointment: AppointmentDocument,
  ctx: MisAttachGenerateContext,
  logger: Logger,
  waitMs: number = MIS_BOOKING_WAIT_MS,
): Promise<void> {
  const appointmentId = String(appointment._id);

  const sync = runMisSync(
    misAuthService,
    appointmentModel,
    appointment,
    ctx,
    logger,
  ).catch((error: unknown): MisAttachResult => {
    logger.error(
      `MIS sync error appointment=${appointmentId}: ${error instanceof Error ? error.message : String(error)}`,
    );
    return { status: 'failed' };
  });

  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), waitMs);
  });
  const result = await Promise.race([sync, timeout]);
  clearTimeout(timer);

  if (result === 'timeout') {
    logger.warn(
      `MIS sync continues in background appointment=${appointmentId} (>${waitMs}ms)`,
    );
    void sync.then((late) => {
      if (late.status === 'failed') {
        logger.error(
          `MIS LATE FAILURE appointment=${appointmentId}: ჯავშანი დარჩა, MIS-ში სერვისი ხელით უნდა მიებას`,
        );
      }
    });
    return;
  }

  if (result.status === 'failed') {
    await appointmentModel.findByIdAndDelete(appointment._id);
    throw new BadRequestException(
      'HIS-ში სერვისის გენერაცია ვერ მოხერხდა. ჯავშანი გაუქმებულია.',
    );
  }

  if (result.status === 'ok') {
    appointment.misGeneratedServiceId = result.serviceId;
  }
}

async function runMisSync(
  misAuthService: MisAuthService,
  appointmentModel: Model<AppointmentDocument>,
  appointment: AppointmentDocument,
  ctx: MisAttachGenerateContext,
  logger: Logger,
): Promise<MisAttachResult> {
  const appointmentId = String(appointment._id);
  const { serviceId, contractId } = resolveMisGenerateCatalog({
    type: appointment.type,
    isFollowUp: appointment.isFollowUp === true,
    clinicCatalog: ctx.clinicCatalog,
  });

  const misPersonId = await ctx.ensurePatient();
  if (!misPersonId) {
    logger.warn(
      `MIS GenerateService skipped appointment=${appointmentId}: no misPersonId`,
    );
    return { status: 'no-patient' };
  }

  const genResult = await misAuthService.generateService(
    {
      ServiceID: serviceId,
      PersonID: misPersonId,
      ContractID: contractId,
      MakeAutoPayment: true,
      DoctorPersonalID: ctx.doctorPersonalId,
      ServiceDate: ctx.serviceDate,
    },
    { ambulatoryBaseUrl: ctx.ambulatoryBaseUrl },
  );
  if (!genResult.success || !genResult.serviceId) return { status: 'failed' };

  // updateOne და არა save(): ფონურად დოკუმენტი შეიძლება უკვე შეცვლილი იყოს
  await appointmentModel.updateOne(
    { _id: appointment._id },
    { $set: { misGeneratedServiceId: genResult.serviceId } },
  );
  logger.log(
    `MIS GenerateService OK appointment=${appointmentId} catalogServiceId=${serviceId} misServiceId=${genResult.serviceId} (PrintForm — GET /appointments/:id/mis-print-forms)`,
  );
  return { status: 'ok', serviceId: genResult.serviceId };
}
