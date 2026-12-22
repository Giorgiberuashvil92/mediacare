import { BadRequestException, Logger } from '@nestjs/common';
import type { Model } from 'mongoose';
import type { AppointmentDocument } from '../appointments/schemas/appointment.schema';
import { MisAuthService } from './mis-auth.service';
import { resolveMisGenerateCatalog } from './mis-generate-service-catalog';

export type MisAttachGenerateContext = {
  /** null — MIS-მა პაციენტი არ მიიღო; ჯავშანი მაინც რჩება */
  misPersonId: string | null;
  doctorPersonalId: string;
  /** MIS GenerateService: `YYYY-MM-DDTHH:mm:ss+04:00` */
  serviceDate: string;
  /** კლინიკის Ambulatory base URL (ექიმის კლინიკიდან) */
  ambulatoryBaseUrl?: string;
  clinicCatalog?: { misServiceIdHomeVisit?: string; misServiceIdVideo?: string; misServiceIdVideoFollowUp?: string; misContractId?: string };
};

/**
 * პაციენტის ჯავშნის შექმნისას (POST შემდეგ):
 * 1) HIS POST …/Services/GenerateService — დაბრუნებული instance serviceId ინახება Appointment-ზე (`misGeneratedServiceId`).
 * 2) PrintForm GET …/PrintForm/GetFormsByServiceID — არა აქ; ყოველთვის GET /appointments/:id/mis-print-forms
 *    (HIS პირდაპირ, Mongo-ში ფორმები არ ინახება).
 *
 * წარუმატებელი GenerateService-ისას appointment იშლება Mongo-დან.
 * თუ MIS-მა პაციენტი არ მიიღო (misPersonId = null), GenerateService არ იგზავნება და ჯავშანი რჩება.
 */
export async function misAttachGeneratedServiceId(
  misAuthService: MisAuthService,
  appointmentModel: Model<AppointmentDocument>,
  appointment: AppointmentDocument,
  ctx: MisAttachGenerateContext,
  logger: Logger,
): Promise<void> {
  if (!ctx.misPersonId) {
    logger.warn(
      `MIS GenerateService skipped appointment=${String(appointment._id)}: no misPersonId`,
    );
    return;
  }

  const { serviceId, contractId } = resolveMisGenerateCatalog({
    type: appointment.type,
    isFollowUp: appointment.isFollowUp === true,
    clinicCatalog: ctx.clinicCatalog,
  });

  const genResult = await misAuthService.generateService(
    {
      ServiceID: serviceId,
      PersonID: ctx.misPersonId,
      ContractID: contractId,
      MakeAutoPayment: true,
      DoctorPersonalID: ctx.doctorPersonalId,
      ServiceDate: ctx.serviceDate,
    },
    { ambulatoryBaseUrl: ctx.ambulatoryBaseUrl },
  );

  if (!genResult.success || !genResult.serviceId) {
    await appointmentModel.findByIdAndDelete(appointment._id);
    throw new BadRequestException(
      'HIS-ში სერვისის გენერაცია ვერ მოხერხდა. ჯავშანი გაუქმებულია.',
    );
  }

  appointment.misGeneratedServiceId = genResult.serviceId;
  await appointment.save();

  logger.log(
    `MIS GenerateService OK appointment=${String(appointment._id)} catalogServiceId=${serviceId} misServiceId=${genResult.serviceId} (PrintForm — GET /appointments/:id/mis-print-forms)`,
  );
}
