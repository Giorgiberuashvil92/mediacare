import { apiService, AppointmentType } from "@/app/_services/api";
import { useAuth } from "@/app/contexts/AuthContext";
import { useLanguage } from "@/app/contexts/LanguageContext";
import Ionicons from "@expo/vector-icons/Ionicons";
import { router, useLocalSearchParams } from "expo-router";
import React, { useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import WebView, { WebViewNavigation } from "react-native-webview";

const parseMoneyParam = (value: unknown): number => {
  const raw = Array.isArray(value) ? value[0] : value;
  const parsed = parseFloat(
    String(raw ?? "")
      .replace(",", ".")
      .replace(/[^\d.]/g, ""),
  );
  return Number.isFinite(parsed) ? parsed : 0;
};

const PaymentMethods = () => {
  const { user } = useAuth();
  const { t } = useLanguage();
  const insets = useSafeAreaInsets();
  const {
    doctorId,
    doctorName,
    selectedDate,
    selectedTime,
    amount,
    consultationFee,
    appointmentType,
    visitAddress,
    problemDescription,
    uploadedFile,
  } = useLocalSearchParams();

  // ლოგი: payment-მა რა params მიიღო make-appointment-დან
  console.log("📥 [payment-methods] მიღებული params:", {
    doctorId,
    selectedDate,
    selectedTime,
    appointmentType,
    uploadedFileType: typeof uploadedFile,
    uploadedFileLength: (uploadedFile as string)?.length ?? 0,
    uploadedFilePreview: (uploadedFile as string)?.slice(0, 150) ?? "",
  });

  const [loading, setLoading] = useState(false);
  const [creatingAppointment, setCreatingAppointment] = useState(false);
  const [showPaymentWebView, setShowPaymentWebView] = useState(false);
  const [paymentUrl, setPaymentUrl] = useState<string>("");
  const [paymentOrderId, setPaymentOrderId] = useState<string>("");
  const processingPaymentRef = useRef(false);

  const consultationFeeAmount = parseMoneyParam(consultationFee);
  const totalAmount = parseMoneyParam(amount) || consultationFeeAmount;

  const handlePayNow = async () => {
    if (!user) {
      Alert.alert("შეცდომა", "გთხოვთ შეხვიდეთ სისტემაში");
      return;
    }

    try {
      setLoading(true);

      // Validate required fields
      if (!doctorId || !selectedDate || !selectedTime) {
        Alert.alert("შეცდომა", "დაკარგულია საჭირო ინფორმაცია");
        setLoading(false);
        return;
      }

      const fee = parseMoneyParam(consultationFee);
      const total = parseMoneyParam(amount) || fee;
      if (total <= 0) {
        Alert.alert("შეცდომა", "კონსულტაციის საფასური ვერ მოიძებნა");
        setLoading(false);
        return;
      }

      // BOG uses the first 25 characters of external_order_id in statements.
      const payer = Array.from(user.name?.trim().replace(/\s+/g, " ") || "");
      const doctor = Array.from(
        typeof doctorName === "string"
          ? doctorName.trim().replace(/\s+/g, " ")
          : "",
      );
      const purpose =
        payer.length && doctor.length
          ? [
              payer.slice(0, Math.max(12, 24 - doctor.length)).join(""),
              doctor.slice(0, Math.max(12, 24 - payer.length)).join(""),
            ].join("/")
          : (payer.length ? payer : doctor).slice(0, 25).join("");
      const uniqueOrderId = `${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
      const externalOrderId = purpose
        ? `${purpose}-${uniqueOrderId}`
        : uniqueOrderId;
      const paymentDescription = [
        "კონსულტაცია",
        user.name?.trim() && `პაციენტი: ${user.name.trim()}`,
        typeof doctorName === "string" && doctorName.trim() &&
          `ექიმი: ${doctorName.trim()}`,
        `${selectedDate} ${selectedTime}`,
      ].filter(Boolean).join(" | ");

      // Create BOG payment order
      console.log("💳 [Payment] Creating BOG payment order:", {
        amount: total,
        description: paymentDescription,
      });

      // Get base URL for callback
      const baseUrl =
        process.env.EXPO_PUBLIC_API_URL || "http://localhost:4001";
      const callbackUrl = `${baseUrl}/payment/callback`;

      const paymentResponse = await apiService.createPaymentOrder({
        amount: total,
        currency: "GEL",
        orderId: externalOrderId,
        description: paymentDescription,
        callbackUrl: callbackUrl,
        captureMethod: "AUTO",
        doctorId: doctorId as string,
      });

      if (!paymentResponse.success || !paymentResponse.paymentUrl) {
        Alert.alert(
          "შეცდომა",
          paymentResponse.error ||
            "გადახდის შექმნა ვერ მოხერხდა. გთხოვთ სცადოთ თავიდან.",
        );
        setLoading(false);
        return;
      }

      // paymentResponse.orderId is BOG's order ID (UUID), which we need for status checks
      const bogOrderId = paymentResponse.orderId;
      if (bogOrderId) {
        setPaymentOrderId(bogOrderId);
      }

      console.log("✅ [Payment] Payment order created:", {
        bogOrderId: paymentResponse.orderId,
        paymentUrl: paymentResponse.paymentUrl,
      });

      // Open payment URL in WebView
      setPaymentUrl(paymentResponse.paymentUrl);
      setShowPaymentWebView(true);
      setLoading(false);
    } catch (error: any) {
      console.error("❌ [Payment] Error creating payment order:", error);
      Alert.alert(
        "შეცდომა",
        error.message ||
          "გადახდის დამუშავება ვერ მოხერხდა. გთხოვთ სცადოთ თავიდან.",
      );
      setLoading(false);
    }
  };

  const handlePaymentSuccess = async () => {
    if (processingPaymentRef.current) return;
    processingPaymentRef.current = true;
    try {
      setLoading(true);
      setCreatingAppointment(true);
      setShowPaymentWebView(false);

      // Wait a bit for BOG to process the payment
      await new Promise((resolve) => setTimeout(resolve, 2000));

      // Check payment status
      const statusResponse = await apiService.getPaymentStatus(
        paymentOrderId,
        doctorId as string,
      );

      // BOG API returns status as "completed" for successful payments
      const isPaymentSuccessful =
        statusResponse.status === "SUCCESS" ||
        statusResponse.status === "PAID" ||
        statusResponse.status === "completed" ||
        statusResponse.status?.toLowerCase() === "completed";

      if (!statusResponse.success || !isPaymentSuccessful) {
        Alert.alert(
          "შეცდომა",
          "გადახდის დადასტურება ვერ მოხერხდა. გთხოვთ დაელოდოთ ან დაგვიკავშირდეთ.",
        );
        setLoading(false);
        return;
      }

      // Validate required fields
      if (!doctorId || !selectedDate || !selectedTime) {
        Alert.alert("შეცდომა", "დაკარგულია საჭირო ინფორმაცია");
        setLoading(false);
        return;
      }

      const fee = parseMoneyParam(consultationFee);
      const total = parseMoneyParam(amount) || fee;
      if (total <= 0) {
        Alert.alert("შეცდომა", "კონსულტაციის საფასური ვერ მოიძებნა");
        setLoading(false);
        return;
      }

      // Create appointment via API
      const appointmentPayload = {
        doctorId: doctorId as string,
        appointmentDate: selectedDate as string,
        appointmentTime: selectedTime as string,
        type: (appointmentType as AppointmentType) || "video",
        consultationFee: fee,
        totalAmount: total,
        paymentMethod: "bog_card",
        paymentStatus: "paid",
        paymentOrderId: paymentOrderId,
        patientDetails: {
          problem: (problemDescription as string) || "",
        },
        documents: [],
        notes: (problemDescription as string) || "",
        visitAddress:
          appointmentType === "home-visit" && visitAddress
            ? (visitAddress as string)
            : undefined,
      };

      console.log(
        "💳 [Payment] Creating appointment after payment:",
        appointmentPayload,
      );

      const response = await apiService.createAppointment(appointmentPayload);

      if (!response.success) {
        Alert.alert(
          "შეცდომა",
          response.message || "ჯავშნის შექმნა ვერ მოხერხდა",
        );
        setLoading(false);
        return;
      }

      const appointmentId = response.data?._id || response.data?.id || "";

      if (!appointmentId) {
        Alert.alert("შეცდომა", "ჯავშნის ID ვერ მოიძებნა");
        setLoading(false);
        return;
      }

      // Upload documents (one or multiple)
      if (uploadedFile) {
        try {
          const parsed = JSON.parse(uploadedFile as string);
          const files = Array.isArray(parsed) ? parsed : [parsed];
          console.log("📤 [payment-methods] დოკუმენტების ატვირთვა:", {
            appointmentId,
            parsedIsArray: Array.isArray(parsed),
            filesCount: files.length,
            files: files.map((f: any) => ({
              name: f?.name,
              type: f?.type,
              hasUri: !!f?.uri,
            })),
          });
          for (let i = 0; i < files.length; i++) {
            const fileData = files[i];
            if (fileData?.uri && fileData?.name && fileData?.type) {
              console.log(
                `📤 [payment-methods] ატვირთვა ${i + 1}/${files.length}:`,
                fileData.name,
              );
              const uploadRes = await apiService.uploadAppointmentDocument(
                appointmentId,
                {
                  uri: fileData.uri,
                  name: fileData.name,
                  type: fileData.type,
                },
              );
              console.log(
                `✅ [payment-methods] ატვირთული ${i + 1}:`,
                uploadRes?.success,
                uploadRes?.data,
              );
            } else {
              console.warn(
                `⚠️ [payment-methods] ფაილი ${i + 1} გამოტოვებული (არასრული):`,
                fileData,
              );
            }
          }
          if (files.length > 0) {
            console.log(
              `✅ [payment-methods] სულ ${files.length} დოკუმენტის ატვირთვა დასრულებული`,
            );
          }
        } catch (uploadErr: any) {
          console.error(
            "❌ [payment-methods] დოკუმენტის ატვირთვის შეცდომა:",
            uploadErr,
          );
          Alert.alert(
            "გაფრთხილება",
            "ჯავშანი შეიქმნა, მაგრამ დოკუმენტის ატვირთვა ვერ მოხერხდა. შეგიძლიათ დოკუმენტი მოგვიანებით ატვირთოთ.",
          );
        }
      } else {
        console.log(
          "📥 [payment-methods] uploadedFile params არ არის — დოკუმენტი არ იტვირთება",
        );
      }

      // Navigate to success page
      router.push({
        pathname: "/screens/appointment/appointment-success",
        params: {
          doctorId: doctorId as string,
          appointmentId: appointmentId,
          selectedDate: selectedDate as string,
          selectedTime: selectedTime as string,
          paymentMethod: "bog_card",
          patientName: user?.name || "",
          problem: (problemDescription as string) || "",
          appointmentNumber: response.data?.appointmentNumber || "",
        },
      });
    } catch (error: any) {
      console.error("❌ [Payment] Error processing payment success:", error);
      Alert.alert(
        "შეცდომა",
        error.message ||
          "გადახდის დამუშავება ვერ მოხერხდა. გთხოვთ დაგვიკავშირდეთ.",
      );
    } finally {
      setLoading(false);
      setCreatingAppointment(false);
    }
  };

  const handleWebViewNavigation = (navState: WebViewNavigation): void => {
    const url = navState.url;
    console.log("🌐 [Payment] WebView navigation:", url);

    // Check if payment was successful
    if (
      url.includes("success") ||
      url.includes("callback") ||
      url.includes("paid")
    ) {
      console.log("✅ [Payment] Payment success detected");
      handlePaymentSuccess();
    } else if (
      url.includes("cancel") ||
      url.includes("error") ||
      url.includes("fail")
    ) {
      console.log("❌ [Payment] Payment cancelled or failed");
      setShowPaymentWebView(false);
      Alert.alert(
        "გადახდა გაუქმდა",
        "გადახდა გაუქმდა ან ვერ მოხერხდა. გთხოვთ სცადოთ თავიდან.",
      );
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity
          style={styles.backButton}
          onPress={() => router.back()}
        >
          <Ionicons name="arrow-back" size={24} color="#333333" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>{t("payment.title")}</Text>
        <View style={styles.placeholder} />
      </View>

      {/* Content */}
      <ScrollView
        style={styles.content}
        contentContainerStyle={styles.contentContainer}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.summaryCard}>
          <View style={styles.summaryRow}>
            <Text style={styles.summaryLabel}>
              {t("payment.consultationFee")}
            </Text>
            <Text style={styles.summaryValue}>{consultationFeeAmount} ₾</Text>
          </View>
        </View>
      </ScrollView>

      {/* Pay Now Button */}
      <View style={styles.buttonContainer}>
        {creatingAppointment && (
          <Text style={styles.creatingText}>
            {t("payment.creatingAppointment")}
          </Text>
        )}
        <View style={styles.amountDisplay}>
          <Text style={styles.amountLabel}>{t("payment.amountDue")}</Text>
          <Text style={styles.amountValue}>{totalAmount} ₾</Text>
        </View>

        <TouchableOpacity
          style={[styles.payNowButton, loading && styles.payNowButtonDisabled]}
          onPress={handlePayNow}
          disabled={loading}
        >
          {loading ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <>
              <Ionicons
                name="lock-closed"
                size={20}
                color="#FFFFFF"
                style={{ marginRight: 8 }}
              />
              <Text style={styles.payNowButtonText}>{t("payment.pay")}</Text>
            </>
          )}
        </TouchableOpacity>
      </View>

      {/* BOG Payment WebView Modal */}
      <Modal
        visible={showPaymentWebView}
        animationType="slide"
        transparent={false}
        presentationStyle="fullScreen"
        onRequestClose={() => {
          setShowPaymentWebView(false);
          Alert.alert("გადახდა გაუქმდა", "გადახდის პროცესი გაუქმდა.");
        }}
      >
        <View
          style={[
            styles.modalOverlay,
            {
              paddingTop: Math.max(insets.top, 44),
              paddingBottom: insets.bottom,
            },
          ]}
        >
          <View style={styles.modalContent}>
            <SafeAreaView style={styles.webViewContainer}>
              <View style={styles.webViewHeader}>
                <Text style={styles.webViewTitle}>BOG გადახდა</Text>
                <TouchableOpacity
                  onPress={() => {
                    setShowPaymentWebView(false);
                    Alert.alert("გადახდა გაუქმდა", "გადახდის პროცესი გაუქმდა.");
                  }}
                  style={styles.webViewCloseButton}
                >
                  <Ionicons name="close" size={24} color="#1F2937" />
                </TouchableOpacity>
              </View>
              {paymentUrl ? (
                <WebView
                  source={{ uri: paymentUrl }}
                  style={styles.webView}
                  javaScriptEnabled={true}
                  domStorageEnabled={true}
                  startInLoadingState={true}
                  scalesPageToFit={true}
                  onNavigationStateChange={handleWebViewNavigation}
                  onError={(syntheticEvent: any) => {
                    const { nativeEvent } = syntheticEvent;
                    console.error("❌ [Payment] WebView error:", nativeEvent);
                    Alert.alert(
                      "შეცდომა",
                      "გადახდის გვერდის ჩატვირთვა ვერ მოხერხდა.",
                    );
                  }}
                />
              ) : (
                <View style={styles.webViewLoading}>
                  <ActivityIndicator size="large" color="#0EA5E9" />
                  <Text style={styles.webViewLoadingText}>იტვირთება...</Text>
                </View>
              )}
            </SafeAreaView>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#F3F4F6",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 12,
    backgroundColor: "#FFFFFF",
    borderBottomWidth: 1,
    borderBottomColor: "#E5E7EB",
  },
  backButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: "#F3F4F6",
    justifyContent: "center",
    alignItems: "center",
  },
  headerTitle: {
    fontSize: 20,
    fontFamily: "Poppins-SemiBold",
    color: "#0F172A",
  },
  placeholder: {
    width: 36,
  },
  content: {
    flex: 1,
  },
  contentContainer: {
    paddingHorizontal: 20,
    paddingTop: 24,
    paddingBottom: 24,
  },
  summaryCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 16,
    padding: 20,
    marginBottom: 24,
    shadowColor: "#000000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 2,
  },
  summaryTitle: {
    fontSize: 18,
    fontFamily: "Poppins-Bold",
    color: "#0F172A",
    marginBottom: 16,
  },
  summaryRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 12,
  },
  summaryLabel: {
    fontSize: 15,
    fontFamily: "Poppins-Regular",
    color: "#6B7280",
  },
  summaryValue: {
    fontSize: 15,
    fontFamily: "Poppins-SemiBold",
    color: "#0F172A",
  },
  summaryDivider: {
    height: 1,
    backgroundColor: "#E5E7EB",
    marginVertical: 12,
  },
  totalLabel: {
    fontSize: 18,
    fontFamily: "Poppins-Bold",
    color: "#0F172A",
  },
  totalValue: {
    fontSize: 20,
    fontFamily: "Poppins-Bold",
    color: "#0EA5E9",
  },
  section: {
    marginBottom: 24,
  },
  sectionTitle: {
    fontSize: 18,
    fontFamily: "Poppins-Bold",
    color: "#0F172A",
    marginBottom: 8,
  },
  sectionSubtitle: {
    fontSize: 14,
    fontFamily: "Poppins-Regular",
    color: "#6B7280",
    marginBottom: 16,
  },
  paymentMethodsList: {
    gap: 12,
  },
  paymentMethodCard: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: "#FFFFFF",
    borderRadius: 14,
    padding: 16,
    borderWidth: 2,
    borderColor: "#E5E7EB",
    shadowColor: "#000000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 8,
    elevation: 2,
  },
  paymentMethodCardActive: {
    borderColor: "#0EA5E9",
    backgroundColor: "#F0F9FF",
  },
  paymentMethodLeft: {
    flexDirection: "row",
    alignItems: "center",
    flex: 1,
  },
  paymentIcon: {
    width: 48,
    height: 48,
    borderRadius: 12,
    justifyContent: "center",
    alignItems: "center",
    marginRight: 12,
  },
  paymentMethodName: {
    fontSize: 16,
    fontFamily: "Poppins-Medium",
    color: "#4B5563",
  },
  paymentMethodNameActive: {
    fontFamily: "Poppins-SemiBold",
    color: "#0F172A",
  },
  radioButton: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: "#D1D5DB",
    justifyContent: "center",
    alignItems: "center",
  },
  radioButtonActive: {
    borderColor: "#0EA5E9",
  },
  radioButtonSelected: {
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: "#0EA5E9",
  },
  securityCard: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#F0FDF4",
    borderRadius: 12,
    padding: 16,
    borderWidth: 1,
    borderColor: "#BBF7D0",
    gap: 12,
  },
  securityText: {
    flex: 1,
    fontSize: 13,
    fontFamily: "Poppins-Regular",
    color: "#166534",
    lineHeight: 18,
  },
  buttonContainer: {
    paddingHorizontal: 20,
    paddingVertical: 16,
    backgroundColor: "#FFFFFF",
    borderTopWidth: 1,
    borderTopColor: "#E5E7EB",
    shadowColor: "#000000",
    shadowOffset: { width: 0, height: -2 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 8,
  },
  amountDisplay: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 12,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: "#E5E7EB",
  },
  amountLabel: {
    fontSize: 14,
    fontFamily: "Poppins-Regular",
    color: "#6B7280",
  },
  amountValue: {
    fontSize: 20,
    fontFamily: "Poppins-Bold",
    color: "#0F172A",
  },
  payNowButton: {
    backgroundColor: "#22C55E",
    borderRadius: 999,
    paddingVertical: 16,
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "center",
    shadowColor: "#22C55E",
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.35,
    shadowRadius: 18,
    elevation: 4,
  },
  payNowButtonText: {
    fontSize: 16,
    fontFamily: "Poppins-SemiBold",
    color: "#FFFFFF",
  },
  creatingText: {
    textAlign: "center",
    marginBottom: 12,
    color: "#333333",
  },
  payNowButtonDisabled: {
    opacity: 0.6,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: "#FFFFFF",
  },
  modalContent: {
    flex: 1,
    width: "100%",
    backgroundColor: "#FFFFFF",
    overflow: "hidden",
  },
  webViewContainer: {
    flex: 1,
    backgroundColor: "#FFFFFF",
  },
  webViewHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: 52,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: "#E5E7EB",
    backgroundColor: "#FFFFFF",
  },
  webViewTitle: {
    fontSize: 16,
    fontFamily: "Poppins-SemiBold",
    color: "#0F172A",
  },
  webViewCloseButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "#F3F4F6",
    justifyContent: "center",
    alignItems: "center",
  },
  webView: {
    flex: 1,
  },
  webViewLoading: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "#FFFFFF",
  },
  webViewLoadingText: {
    marginTop: 12,
    fontSize: 16,
    fontFamily: "Poppins-Regular",
    color: "#6B7280",
  },
});

export default PaymentMethods;
