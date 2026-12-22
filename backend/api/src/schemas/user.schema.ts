import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type UserDocument = User & Document;

export enum UserRole {
  PATIENT = 'patient',
  DOCTOR = 'doctor',
  ADMIN = 'admin',
}

export enum ApprovalStatus {
  PENDING = 'pending',
  APPROVED = 'approved',
  REJECTED = 'rejected',
}

export enum DoctorStatus {
  AWAITING_SCHEDULE = 'awaiting_schedule', // დამტკიცებულია, მაგრამ გრაფიკი არ აქვს
  ACTIVE = 'active', // გრაფიკი აქვს, პაციენტებზე ჩანს
}

export enum Gender {
  MALE = 'male',
  FEMALE = 'female',
  OTHER = 'other',
}

@Schema({ timestamps: true })
export class User {
  @Prop({ required: true, enum: UserRole })
  role: UserRole;

  @Prop({ required: true })
  name: string;

  /** ინგლისური სახელი (ექიმებისთვის, EN ენაზე ჩვენებისთვის) */
  @Prop()
  nameEn?: string;

  /** რუსული სახელი (ექიმებისთვის, RU ენაზე ჩვენებისთვის) */
  @Prop()
  nameRu?: string;

  @Prop({ required: true })
  email: string;

  @Prop({ required: true })
  password: string;

  @Prop()
  phone?: string;

  @Prop()
  idNumber?: string; // Personal ID number (პირადი ნომერი)

  /** მოქალაქეობა — MIS AddOrUpdatePatient-ს ჯავშნისას გადაეცემა */
  @Prop()
  citizenship?: string;

  @Prop()
  misPersonId?: string; // PersonID returned from MIS Ambulatory API

  @Prop({ type: Object, default: {} })
  misPersonIdsByClinic?: Record<string, string>;

  /** GenerateService-ის პასუხის ID (ფორმების გენერაციისთვის შემდეგ ეტაპზე) */
  @Prop()
  misGeneratedServiceId?: string;

  @Prop()
  dateOfBirth?: Date;

  @Prop({ enum: Gender })
  gender?: Gender;

  @Prop()
  profileImage?: string;

  @Prop()
  address?: string;

  @Prop()
  addressEn?: string;

  @Prop()
  addressRu?: string;

  @Prop()
  identificationDocument?: string; // File path/URL for identification document (PDF or Image) - for patients and doctors

  @Prop()
  licenseNumber?: string;

  @Prop({ default: false })
  isVerified: boolean;

  @Prop({ default: true })
  isActive: boolean;

  @Prop({ enum: ApprovalStatus, default: ApprovalStatus.PENDING })
  approvalStatus: ApprovalStatus;

  // Doctor specific status (for workflow: awaiting_schedule -> active)
  @Prop({ enum: DoctorStatus })
  doctorStatus?: DoctorStatus;

  // Doctor specific fields
  @Prop()
  specialization?: string;

  @Prop()
  licenseDocument?: string; // File path/URL for medical license (PDF or Image)

  @Prop()
  contractDocument?: string; // Contract text content as string

  /** ადმინის ჩანაწერი ექიმის შესახებ დეტალურად (აპში „ექიმის შესახებ“) */
  @Prop()
  adminNotes?: string;

  @Prop()
  adminNotesEn?: string;

  @Prop()
  adminNotesRu?: string;

  @Prop()
  degrees?: string;

  @Prop()
  experience?: string;

  @Prop()
  consultationFee?: number;

  @Prop()
  followUpFee?: number;

  @Prop()
  videoConsultationFee?: number; // ვიდეო კონსულტაციის ფასი

  @Prop()
  homeVisitFee?: number; // ბინაზე ვიზიტის ფასი

  /** კლინიკა/ორგანიზაცია — გადახდის merchantId-ისთვის */
  @Prop({ type: Types.ObjectId, ref: 'Clinic' })
  clinicId?: Types.ObjectId;

  @Prop()
  about?: string;

  @Prop()
  aboutEn?: string;

  @Prop()
  aboutRu?: string;

  @Prop()
  location?: string;

  @Prop()
  locationEn?: string;

  @Prop()
  locationRu?: string;

  @Prop({ default: 0 })
  rating: number;

  @Prop({ default: 0 })
  reviewCount: number;

  @Prop({ default: false })
  isTopRated?: boolean;

  // Minimum working days doctor must have scheduled in the next 2 weeks
  // Admin sets this requirement (e.g., 10 means doctor must have at least 10 days with availability in next 14 days)
  @Prop({ default: 0 })
  minWorkingDaysRequired?: number;

  // Identomat verification images (for admin panel)
  @Prop()
  identomatFaceImage?: string; // Face image URL from Identomat

  @Prop()
  identomatDocumentFrontImage?: string; // Document front image URL from Identomat

  @Prop()
  identomatDocumentBackImage?: string; // Document back image URL from Identomat

  @Prop()
  identomatPassportImage?: string; // Passport image URL from Identomat

  @Prop({ type: Object })
  identomatFullData?: any; // Full Identomat response data for admin panel

  @Prop()
  createdAt?: Date;

  @Prop()
  updatedAt?: Date;

  // Password reset fields
  @Prop()
  passwordResetToken?: string;

  @Prop()
  passwordResetExpires?: Date;
}

export const UserSchema = SchemaFactory.createForClass(User);

UserSchema.index({ email: 1, role: 1 }, { unique: true });
UserSchema.index(
  { phone: 1, role: 1 },
  {
    unique: true,
    partialFilterExpression: {
      phone: { $exists: true, $type: 'string', $gt: '' },
    },
  },
);
