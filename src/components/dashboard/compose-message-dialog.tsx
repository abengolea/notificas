"use client"

import { useForm } from "react-hook-form"
import { useState, useRef, useEffect, useCallback, type ClipboardEvent } from 'react';
import { z } from "zod"
import { zodResolver } from "@hookform/resolvers/zod"
import {
    AlignCenter,
    AlignJustify,
    AlignLeft,
    AlignRight,
    Bold,
    Eraser,
    Italic,
    Link as LinkIcon,
    List,
    ListOrdered,
    Layers,
    Loader2,
    Mail,
    MessageCircle,
    PenSquare,
    Quote,
    Underline,
} from "lucide-react"

import {
    canAffordCredits,
    creditsRequiredForIndividualSend,
    normalizeEnviosDisponibles,
    type CanalIndividual,
} from "@/lib/envios";
import { isSyntheticCampaignEmail, phoneDigits } from "@/lib/parse-campaign-csv";
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { useToast } from "@/hooks/use-toast"
import { SrtAdhesionWarning } from "@/components/art/srt-adhesion-warning";
import { OrgWaTemplatePicker } from "@/components/empresa/org-wa-template-picker";
import type { SavedWaTemplate, User } from "@/lib/types";
import { scheduleEmail, sendEmailManually, type SendEmailResult } from "@/lib/email";
import { addDoc, collection, updateDoc, doc, increment, onSnapshot } from "firebase/firestore";
import { auth, db } from "@/lib/firebase";
import { PDFUpload } from "./pdf-upload";
import { uploadPDF, type UploadedFile } from "@/lib/storage";
import { EmailAutocomplete } from "@/components/ui/email-autocomplete";
import { persistirContactoDestinatario } from "@/lib/contactos";
import {
    clearComposeDraft,
    hasComposeDraftContent,
    readComposeDraft,
    writeComposeDraft,
} from "@/lib/compose-draft";
import {
    escapeHtml,
    normalizeLinkInput,
    plainTextToHtml,
    sanitizeRichTextHtml,
    stripRichTextToPlainText,
} from "@/lib/rich-text";
import { usesNotificasDefaultTemplate, WA_DEFAULT_TEMPLATE_NAME, WA_TEMPLATE_DEFAULT_VARS } from "@/lib/wa-template-fields";
import { EnviosSaldoCallout } from "@/components/dashboard/envios-saldo-callout";
import { buildCampaignMailHtml, CAMPAIGN_MAILBOX_MODE, campaignBodyToHtmlFragment } from "@/lib/campaign-email-html";
import {
  DEFAULT_MESSAGE_KIND,
  MESSAGE_KINDS,
  MESSAGE_KIND_OPTIONS,
  messageKindSentLine,
  normalizeMessageKind,
} from "@/lib/message-kind";
import { resolveCampaignSenderDisplay } from "@/lib/campaign-sender";

type SelectedAttachment = {
  file: File;
  name: string;
  size: number;
  preview?: string;
};

const PHONE_RE = /^[\d\s\+\-\(\)]{8,25}$/;

const messageSchema = z.object({
  canal: z.enum(["email", "whatsapp", "ambos"]),
  recipient: z.string().optional(),
  recipientName: z.string().optional().refine((v) => !v || v.trim().length >= 2, "Ingresá el nombre y apellido del destinatario"),
  recipientDni: z.string().optional().refine((v) => !v || /^\d{7,8}$/.test(v.replace(/\D/g, "")), "DNI de 7 u 8 dígitos"),
  recipientCuit: z.string().optional().refine((v) => !v || /^\d{11}$/.test(v.replace(/\D/g, "")), "CUIT de 11 dígitos"),
  recipientPhone: z.string().optional(),
  subject: z
    .string()
    .trim()
    .min(1, { message: "El asunto es obligatorio." })
    .max(200, { message: "El asunto no puede superar 200 caracteres." }),
  content: z.string().refine((value) => stripRichTextToPlainText(value).length >= 10, {
    message: "El mensaje debe tener al menos 10 caracteres.",
  }),
  attachments: z.array(z.custom<SelectedAttachment>()).optional(),
  notificationType: z.enum(["ORDINARY", "SRT_ART"]).optional(),
  /** Cómo se nombra el mensaje en el correo (notificación, comunicación, intimación). */
  messageKind: z.enum(MESSAGE_KINDS).optional(),
}).superRefine((data, ctx) => {
  if (data.canal === "email" || data.canal === "ambos") {
    const email = data.recipient?.trim() || "";
    if (!email || !z.string().email().safeParse(email).success) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["recipient"],
        message: "Dirección de correo electrónico inválida.",
      });
    }
  }
  if (data.canal === "whatsapp" || data.canal === "ambos") {
    const phone = data.recipientPhone?.trim() || "";
    if (!phone) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["recipientPhone"],
        message: "El teléfono WhatsApp es obligatorio.",
      });
    } else if (!PHONE_RE.test(phone)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["recipientPhone"],
        message: "Número inválido. Ej: +54 11 1234-5678",
      });
    }
  }
});

type MessageFormValues = z.infer<typeof messageSchema>

type RichTextEditorProps = {
    value: string;
    disabled?: boolean;
    onChange: (value: string) => void;
    onBlur: () => void;
};

function RichTextEditor({ value, disabled, onChange, onBlur }: RichTextEditorProps) {
    const editorRef = useRef<HTMLDivElement | null>(null);
    const isEditorFocusedRef = useRef(false);
    const isEmpty = stripRichTextToPlainText(value).length === 0;

    useEffect(() => {
        const editor = editorRef.current;
        // No pisar el DOM mientras el usuario escribe: evita perder texto al hacer blur/clic fuera
        if (!editor || isEditorFocusedRef.current) return;
        if (editor.innerHTML === value) return;
        editor.innerHTML = value || "";
    }, [value]);

    const syncFromEditor = useCallback(() => {
        const html = editorRef.current?.innerHTML || "";
        onChange(stripRichTextToPlainText(html) ? html : "");
    }, [onChange]);

    const sanitizeAndSync = useCallback(() => {
        const editor = editorRef.current;
        if (!editor) return;
        const sanitized = sanitizeRichTextHtml(editor.innerHTML);
        editor.innerHTML = stripRichTextToPlainText(sanitized) ? sanitized : "";
        onChange(editor.innerHTML);
    }, [onChange]);

    const exec = useCallback((command: string, commandValue?: string) => {
        const editor = editorRef.current;
        if (!editor || disabled) return;
        editor.focus();
        document.execCommand(command, false, commandValue);
        syncFromEditor();
    }, [disabled, syncFromEditor]);

    const handlePaste = useCallback((event: ClipboardEvent<HTMLDivElement>) => {
        if (disabled) return;
        event.preventDefault();
        const html = event.clipboardData.getData("text/html");
        const text = event.clipboardData.getData("text/plain");
        const pastedHtml = html ? sanitizeRichTextHtml(html) : plainTextToHtml(text);
        document.execCommand("insertHTML", false, pastedHtml || escapeHtml(text));
        syncFromEditor();
    }, [disabled, syncFromEditor]);

    const handleBlur = useCallback(() => {
        isEditorFocusedRef.current = false;
        syncFromEditor();
        sanitizeAndSync();
        onBlur();
    }, [onBlur, sanitizeAndSync, syncFromEditor]);

    const createLink = useCallback(() => {
        if (disabled) return;
        const rawUrl = window.prompt("Pegá el enlace que querés insertar:");
        if (!rawUrl) return;
        const safeUrl = normalizeLinkInput(rawUrl);
        if (!safeUrl) return;
        exec("createLink", safeUrl);
        sanitizeAndSync();
    }, [disabled, exec, sanitizeAndSync]);

    const toolbarButtonClass = "h-8 w-8 p-0";

    return (
        <div className="rounded-md border border-input bg-background">
            <div className="flex flex-wrap items-center gap-1 border-b bg-muted/30 p-2">
                <select
                    aria-label="Formato de párrafo"
                    className="h-8 rounded-md border border-input bg-background px-2 text-xs"
                    disabled={disabled}
                    defaultValue="p"
                    onChange={(event) => exec("formatBlock", `<${event.target.value}>`)}
                >
                    <option value="p">Párrafo</option>
                    <option value="h2">Título</option>
                    <option value="h3">Subtítulo</option>
                    <option value="blockquote">Cita</option>
                </select>
                <Button type="button" variant="ghost" size="icon" className={toolbarButtonClass} disabled={disabled} title="Negrita" onMouseDown={(e) => e.preventDefault()} onClick={() => exec("bold")}>
                    <Bold className="h-4 w-4" />
                </Button>
                <Button type="button" variant="ghost" size="icon" className={toolbarButtonClass} disabled={disabled} title="Cursiva" onMouseDown={(e) => e.preventDefault()} onClick={() => exec("italic")}>
                    <Italic className="h-4 w-4" />
                </Button>
                <Button type="button" variant="ghost" size="icon" className={toolbarButtonClass} disabled={disabled} title="Subrayado" onMouseDown={(e) => e.preventDefault()} onClick={() => exec("underline")}>
                    <Underline className="h-4 w-4" />
                </Button>
                <Button type="button" variant="ghost" size="icon" className={toolbarButtonClass} disabled={disabled} title="Lista" onMouseDown={(e) => e.preventDefault()} onClick={() => exec("insertUnorderedList")}>
                    <List className="h-4 w-4" />
                </Button>
                <Button type="button" variant="ghost" size="icon" className={toolbarButtonClass} disabled={disabled} title="Lista numerada" onMouseDown={(e) => e.preventDefault()} onClick={() => exec("insertOrderedList")}>
                    <ListOrdered className="h-4 w-4" />
                </Button>
                <Button type="button" variant="ghost" size="icon" className={toolbarButtonClass} disabled={disabled} title="Cita" onMouseDown={(e) => e.preventDefault()} onClick={() => exec("formatBlock", "<blockquote>")}>
                    <Quote className="h-4 w-4" />
                </Button>
                <Button type="button" variant="ghost" size="icon" className={toolbarButtonClass} disabled={disabled} title="Alinear izquierda" onMouseDown={(e) => e.preventDefault()} onClick={() => exec("justifyLeft")}>
                    <AlignLeft className="h-4 w-4" />
                </Button>
                <Button type="button" variant="ghost" size="icon" className={toolbarButtonClass} disabled={disabled} title="Centrar" onMouseDown={(e) => e.preventDefault()} onClick={() => exec("justifyCenter")}>
                    <AlignCenter className="h-4 w-4" />
                </Button>
                <Button type="button" variant="ghost" size="icon" className={toolbarButtonClass} disabled={disabled} title="Alinear derecha" onMouseDown={(e) => e.preventDefault()} onClick={() => exec("justifyRight")}>
                    <AlignRight className="h-4 w-4" />
                </Button>
                <Button type="button" variant="ghost" size="icon" className={toolbarButtonClass} disabled={disabled} title="Justificar" onMouseDown={(e) => e.preventDefault()} onClick={() => exec("justifyFull")}>
                    <AlignJustify className="h-4 w-4" />
                </Button>
                <Button type="button" variant="ghost" size="icon" className={toolbarButtonClass} disabled={disabled} title="Insertar enlace" onMouseDown={(e) => e.preventDefault()} onClick={createLink}>
                    <LinkIcon className="h-4 w-4" />
                </Button>
                <Button type="button" variant="ghost" size="icon" className={toolbarButtonClass} disabled={disabled} title="Limpiar formato" onMouseDown={(e) => e.preventDefault()} onClick={() => exec("removeFormat")}>
                    <Eraser className="h-4 w-4" />
                </Button>
            </div>
            <div className="relative">
                {isEmpty && (
                    <span className="pointer-events-none absolute left-3 top-3 text-sm text-muted-foreground">
                        Escribe tu mensaje certificado aquí. También podés pegar texto con formato.
                    </span>
                )}
                <div
                    ref={editorRef}
                    role="textbox"
                    aria-multiline="true"
                    data-compose-editor="true"
                    contentEditable={!disabled}
                    suppressContentEditableWarning
                    className="max-h-[min(320px,38vh)] min-h-[200px] overflow-y-auto rounded-b-md px-3 py-3 text-sm leading-6 outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 [&_a]:text-primary [&_a]:underline [&_blockquote]:border-l-4 [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground [&_h2]:text-xl [&_h2]:font-semibold [&_h3]:text-lg [&_h3]:font-semibold [&_ol]:list-decimal [&_ol]:pl-6 [&_p]:mb-2 [&_ul]:list-disc [&_ul]:pl-6"
                    onFocus={() => {
                        isEditorFocusedRef.current = true;
                    }}
                    onInput={syncFromEditor}
                    onBlur={handleBlur}
                    onPaste={handlePaste}
                    onDrop={(event) => event.preventDefault()}
                />
            </div>
        </div>
    );
}

const COMPOSE_FORM_ID = "compose-certified-message";

export function ComposeMessageDialog({ children, open, onOpenChange, user, initialContact, orgId }: { children?: React.ReactNode, open: boolean, onOpenChange: (open: boolean) => void, user: User, initialContact?: { email: string, nombre?: string, telefono?: string }, orgId?: string }) {
    const [isSending, setIsSending] = useState(false);
    const [artEnabled, setArtEnabled] = useState(false);
    const [orgWaTemplate, setOrgWaTemplate] = useState<SavedWaTemplate | null>(null);
    const [orgWaChoiceReady, setOrgWaChoiceReady] = useState(false);
    const [orgCreditos, setOrgCreditos] = useState<number | null>(null);
    const [userCreditos, setUserCreditos] = useState<number | null>(null);
    const [orgNombre, setOrgNombre] = useState("");
    const [selectedFiles, setSelectedFiles] = useState<SelectedAttachment[]>([]);
    const isExecutingRef = useRef(false);
    const currentExecutionIdRef = useRef<string | null>(null);
    const skipDraftSaveRef = useRef(false);
    const showDraftSavedToastRef = useRef(false);
    const saldoRef = useRef(0);
    const { toast } = useToast();
    const form = useForm<MessageFormValues>({
        resolver: zodResolver(messageSchema),
        mode: "onBlur", // Evita validar en cada tecla mientras el usuario escribe o busca contactos
        defaultValues: {
            canal: "email",
            recipient: "",
            recipientName: "",
            recipientDni: "",
            recipientCuit: "",
            recipientPhone: "",
            subject: "",
            content: "",
            attachments: [],
            notificationType: "ORDINARY",
            messageKind: DEFAULT_MESSAGE_KIND,
        },
    });

    const canal = (form.watch("canal") || "email") as CanalIndividual;
    const creditsNeeded = creditsRequiredForIndividualSend(canal);
    const saldo = orgId
        ? normalizeEnviosDisponibles(orgCreditos)
        : normalizeEnviosDisponibles(userCreditos ?? user.creditos);
    const waitingSaldo = orgId
        ? orgCreditos === null
        : userCreditos === null && normalizeEnviosDisponibles(user.creditos) <= 0;
    const canAfford = canAffordCredits(saldo, creditsNeeded);
    saldoRef.current = saldo;
    const needsEmail = canal === "email" || canal === "ambos";
    const needsPhone = canal === "whatsapp" || canal === "ambos";
    const isSuspended = user.estado === 'suspendido';

    useEffect(() => {
        if (!orgId) {
            setOrgCreditos(null);
            setOrgNombre("");
            return;
        }
        const unsub = onSnapshot(
            doc(db, "organizations", orgId),
            (snap) => {
                const data = snap.data();
                setOrgCreditos(normalizeEnviosDisponibles(data?.creditos));
                setOrgNombre(String(data?.nombre || "").trim());
            },
            () => {
                setOrgCreditos(0);
                setOrgNombre("");
            },
        );
        return () => unsub();
    }, [orgId]);

    useEffect(() => {
        if (orgId || !user.uid) {
            setUserCreditos(null);
            return;
        }
        const unsub = onSnapshot(
            doc(db, "users", user.uid),
            (snap) => {
                setUserCreditos(normalizeEnviosDisponibles(snap.data()?.creditos));
            },
            () => {
                setUserCreditos(0);
            },
        );
        return () => unsub();
    }, [orgId, user.uid]);

    useEffect(() => {
        if (!orgId) {
            setArtEnabled(false);
            setOrgWaTemplate(null);
            setOrgWaChoiceReady(false);
            return;
        }
        void fetch(`/api/art/status?orgId=${encodeURIComponent(orgId)}`)
            .then((r) => r.json())
            .then((d) => setArtEnabled(d.enabled === true))
            .catch(() => setArtEnabled(false));
    }, [orgId]);

    const persistRecipientContact = useCallback(async () => {
        if (!user.uid) return;

        const email = form.getValues('recipient')?.trim();
        const phone = form.getValues('recipientPhone')?.trim();
        if (!email) return;

        const emailValid = await form.trigger('recipient');
        if (!emailValid || !email) return;

        const phoneValid = phone ? await form.trigger('recipientPhone') : true;
        if (!phoneValid) return;

        void persistirContactoDestinatario(user.uid, email, phone || undefined);
    }, [form, user.uid]);

    const flushRichTextToForm = useCallback(() => {
        const editor = document.querySelector("[data-compose-editor='true']");
        if (!(editor instanceof HTMLElement)) return;
        const sanitized = sanitizeRichTextHtml(editor.innerHTML);
        form.setValue("content", stripRichTextToPlainText(sanitized) ? sanitized : "", {
            shouldDirty: true,
            shouldValidate: form.formState.isSubmitted,
        });
    }, [form]);

    const saveDraftFromForm = useCallback((): boolean => {
        if (!user.uid) return false;

        if (document.activeElement instanceof HTMLElement) {
            document.activeElement.blur();
        }

        const values = form.getValues();
        const draft = {
            canal: values.canal || "email",
            recipient: values.recipient || "",
            recipientName: values.recipientName || "",
            recipientDni: values.recipientDni || "",
            recipientCuit: values.recipientCuit || "",
            recipientPhone: values.recipientPhone || "",
            subject: values.subject || "",
            content: values.content || "",
            savedAt: Date.now(),
        };

        if (hasComposeDraftContent(draft)) {
            writeComposeDraft(user.uid, draft);
            return true;
        }

        clearComposeDraft(user.uid);
        return false;
    }, [form, user.uid]);

    const handleOpenChange = useCallback((nextOpen: boolean) => {
        if (!nextOpen && !skipDraftSaveRef.current) {
            const saved = saveDraftFromForm();
            if (saved && showDraftSavedToastRef.current) {
                toast({
                    title: "Mensaje guardado en borradores",
                    description: "Tu mensaje no se borró. Podés retomarlo desde la carpeta Borradores.",
                });
            }
            showDraftSavedToastRef.current = false;
        }
        skipDraftSaveRef.current = false;
        onOpenChange(nextOpen);
    }, [onOpenChange, saveDraftFromForm, toast]);

    // Establecer contacto inicial o restaurar borrador local al abrir el diálogo
    useEffect(() => {
        if (!open || !user.uid) return;

        if (initialContact) {
            form.setValue("canal", "email");
            form.setValue("recipient", initialContact.email);
            if (initialContact.telefono) form.setValue("recipientPhone", initialContact.telefono);
            return;
        }

        const draft = readComposeDraft(user.uid);
        if (draft && hasComposeDraftContent(draft)) {
            const draftCanal: CanalIndividual = draft.canal
                || (draft.recipientPhone?.trim() ? "ambos" : "email");
            form.setValue("canal", draftCanal);
            form.setValue("recipient", draft.recipient || "");
            form.setValue("recipientName", draft.recipientName || "");
            form.setValue("recipientDni", draft.recipientDni || "");
            form.setValue("recipientCuit", draft.recipientCuit || "");
            form.setValue("recipientPhone", draft.recipientPhone || "");
            form.setValue("subject", draft.subject || "");
            form.setValue("content", draft.content || "");
            return;
        }

        form.setValue("canal", "email");
        form.setValue("recipient", "");
        form.setValue("recipientPhone", "");
        form.setValue("subject", "");
    }, [open, initialContact, form, user.uid]);

    // Autoguardar borrador en el navegador mientras se redacta
    useEffect(() => {
        if (!open || !user.uid) return;

        const subscription = form.watch((values) => {
            const draft = {
                canal: values.canal || "email",
                recipient: values.recipient || "",
                recipientName: values.recipientName || "",
                recipientDni: values.recipientDni || "",
                recipientCuit: values.recipientCuit || "",
                recipientPhone: values.recipientPhone || "",
                subject: values.subject || "",
                content: values.content || "",
                savedAt: Date.now(),
            };
            if (!hasComposeDraftContent(draft)) {
                clearComposeDraft(user.uid);
                return;
            }
            writeComposeDraft(user.uid, draft);
        });

        return () => subscription.unsubscribe();
    }, [open, form, user.uid]);

    const onSubmit = useCallback(async (data: MessageFormValues) => {
        if (isSuspended) {
            toast({
                title: "Cuenta Suspendida",
                description: "No puedes enviar mensajes. Por favor, regulariza tu situación de pago.",
                variant: "destructive",
            });
            return;
        }

        const sanitizedContent = sanitizeRichTextHtml(data.content);
        const plainContent = stripRichTextToPlainText(sanitizedContent);
        if (plainContent.length < 10) {
            form.setError("content", {
                type: "manual",
                message: "El mensaje debe tener al menos 10 caracteres.",
            });
            return;
        }

        if (artEnabled && data.notificationType !== "ORDINARY" && data.notificationType !== "SRT_ART") {
            toast({
                title: "Clasificá el envío",
                description: "Elegí comunicación ordinaria o notificación electrónica SRT.",
                variant: "destructive",
            });
            return;
        }

        const sendCredits = creditsRequiredForIndividualSend(data.canal);
        if (!canAffordCredits(saldoRef.current, sendCredits)) {
            toast({
                title: sendCredits > 1 ? "Necesitás 2 envíos" : "Sin envíos",
                description: sendCredits > 1
                    ? orgId
                        ? "Email + WhatsApp se cobran como 2 envíos. Recargá el saldo de la empresa para enviar por las dos vías."
                        : "Email + WhatsApp se cobran como 2 envíos. Recargá tu saldo para enviar por las dos vías."
                    : orgId
                        ? "La empresa no tiene envíos suficientes para enviar un mensaje certificado."
                        : "No tenés envíos suficientes para enviar un mensaje certificado.",
                variant: "destructive",
            });
            return;
        }

        if (isExecutingRef.current) return;

        isExecutingRef.current = true;
        const executionId = Math.random().toString(36).substring(7);
        currentExecutionIdRef.current = executionId;
        setIsSending(true);

        try {
            const subject = data.subject.trim();
            const sendCanal = data.canal;
            const sendCredits = creditsRequiredForIndividualSend(sendCanal);
            const phoneForWhatsApp = (sendCanal === "whatsapp" || sendCanal === "ambos")
                ? (data.recipientPhone?.trim() || undefined)
                : undefined;
            const realEmail = data.recipient?.trim().toLowerCase() || "";
            const recipientEmail = sendCanal === "whatsapp"
                ? (realEmail && !isSyntheticCampaignEmail(realEmail)
                    ? realEmail
                    : `wa-${phoneDigits(phoneForWhatsApp)}@notificas.internal`)
                : realEmail;

            const senderEmail = auth.currentUser?.email || user.email;
            const senderDisplay = resolveCampaignSenderDisplay({
                orgNombre: orgNombre || user.perfil?.nombre,
                fallbackEmail: senderEmail,
            });

            if (realEmail && !isSyntheticCampaignEmail(realEmail)) {
                void persistirContactoDestinatario(user.uid, realEmail, phoneForWhatsApp || data.recipientPhone?.trim());
            }

            let uploadedAttachments: UploadedFile[] = [];

            const mailId = await Promise.race([
                scheduleEmail({
                    to: recipientEmail,
                    subject,
                    html: '<p>Cargando contenido...</p>',
                    from: 'contacto@notificas.com',
                    replyTo: senderEmail,
                    senderName: senderDisplay,
                    recipientName: data.recipientName?.trim()
                        || (realEmail && !isSyntheticCampaignEmail(realEmail) ? realEmail.split('@')[0] : undefined)
                        || phoneForWhatsApp
                        || recipientEmail.split('@')[0],
                    recipientEmail,
                    recipientPhone: phoneForWhatsApp,
                    recipientDni: data.recipientDni?.replace(/\D/g, "") || undefined,
                    recipientCuit: data.recipientCuit?.replace(/\D/g, "") || undefined,
                    createdBy: user.uid,
                    orgId,
                    waOnly: sendCanal === "whatsapp",
                    skipAutoSend: true,
                    ...(artEnabled && (data.notificationType === "ORDINARY" || data.notificationType === "SRT_ART")
                        ? { notificationType: data.notificationType }
                        : {}),
                    ...(orgWaTemplate && (sendCanal === "whatsapp" || sendCanal === "ambos")
                        ? {
                            waTemplateName: orgWaTemplate.templateName,
                            waTemplateLang: orgWaTemplate.templateLang,
                            waTemplateVariables: orgWaTemplate.templateVariables,
                            waUrlButton: orgWaTemplate.urlButton,
                            ...(orgWaTemplate.templateBody
                              ? { waTemplateBody: orgWaTemplate.templateBody }
                              : {}),
                          }
                        : orgWaChoiceReady && (sendCanal === "whatsapp" || sendCanal === "ambos")
                          ? {
                              waTemplateName: WA_DEFAULT_TEMPLATE_NAME,
                              waTemplateLang: "es_AR",
                              waTemplateVariables: WA_TEMPLATE_DEFAULT_VARS,
                            }
                          : {}),
                }),
                new Promise<never>((_, reject) =>
                    setTimeout(() => reject(new Error('No se pudo crear el mensaje. Revisa tu conexión e intentá de nuevo.')), 30_000)
                ),
            ]);

            if (selectedFiles.length > 0) {
                toast({
                    title: "Subiendo archivos adjuntos...",
                    description: `Subiendo ${selectedFiles.length} archivo(s). Esto puede tomar unos minutos.`,
                    variant: "default",
                });
                const uploadPromises = selectedFiles.map((file) =>
                    uploadPDF(file.file, mailId, user.uid || 'anonymous')
                );
                const results = await Promise.allSettled(uploadPromises);
                const failed = results.filter((r) => r.status === 'rejected');
                uploadedAttachments = results
                    .filter((r): r is PromiseFulfilledResult<UploadedFile> => r.status === 'fulfilled')
                    .map((r) => r.value);
                if (failed.length > 0) {
                    toast({
                        title: "Algunos archivos no se pudieron subir",
                        description: `${uploadedAttachments.length} de ${selectedFiles.length} archivo(s) subido(s). El mensaje se enviará con los adjuntos disponibles.`,
                        variant: "destructive",
                    });
                } else {
                    toast({
                        title: "Archivos adjuntos subidos",
                        description: `${uploadedAttachments.length} archivo(s) subido(s) exitosamente.`,
                        variant: "default",
                    });
                }
            }

            const messageKind = normalizeMessageKind(data.messageKind);
            const mailboxRecipientEmail = realEmail && !isSyntheticCampaignEmail(realEmail)
                ? realEmail
                : (phoneForWhatsApp || recipientEmail);
            const mailboxRecipientName = data.recipientName?.trim()
                || (realEmail && !isSyntheticCampaignEmail(realEmail) ? realEmail.split("@")[0] : undefined)
                || phoneForWhatsApp
                || recipientEmail.split("@")[0];
            const html = buildCampaignMailHtml({
                recipientEmail: mailboxRecipientEmail,
                recipientName: mailboxRecipientName,
                sender: senderDisplay,
                bodyHtml: campaignBodyToHtmlFragment(sanitizedContent || plainContent),
                attachments: uploadedAttachments.map((file) => ({
                    nombre: file.name,
                    url: file.url,
                    hash: file.hash || "",
                    size: file.size,
                })),
                mode: CAMPAIGN_MAILBOX_MODE,
                kind: messageKind,
                previewText: messageKindSentLine(messageKind, senderDisplay),
            });

            const mailRef = doc(db, 'mail', mailId);
            const updateData: Record<string, unknown> = {
                messageKind,
                'message.html': html,
                'message.content': sanitizedContent,
                'message.contentText': plainContent,
                'message.details': {
                    fecha: new Date().toLocaleDateString('es-ES'),
                    attachmentsCount: uploadedAttachments.length,
                },
            };

            if (uploadedAttachments.length > 0) {
                updateData.attachments = uploadedAttachments.map((file, index) => ({
                    id: `${mailId}_${index}`,
                    fileName: file.name,
                    fileUrl: file.url,
                    fileSize: file.size,
                    uploadedAt: file.uploadedAt,
                    hash: file.hash,
                    integrityCertificate: file.integrityCertificate,
                }));
                updateData.attachmentsHashes = uploadedAttachments.map((file) => file.hash);
            }

            await Promise.race([
                updateDoc(mailRef, updateData),
                new Promise((_, reject) =>
                    setTimeout(() => reject(new Error('Timeout al guardar el mensaje. Revisa tu conexión.')), 30_000)
                ),
            ]);

            let sendResult: SendEmailResult;
            try {
                sendResult = await sendEmailManually(mailId);
            } catch (sendErr: unknown) {
                const msg = sendErr instanceof Error ? sendErr.message : 'Error al enviar';
                toast({
                    title: "Error al enviar",
                    description: msg,
                    variant: "destructive",
                });
                return;
            }

            try {
                const creditOps = async () => {
                    if (orgId) return;
                    const userRef = doc(db, 'users', user.uid);
                    await updateDoc(userRef, {
                        creditos: increment(-sendCredits),
                        updatedAt: new Date(),
                    });
                    const destLabel = sendCanal === "whatsapp"
                        ? (phoneForWhatsApp || recipientEmail)
                        : recipientEmail;
                    const viaLabel = sendCanal === "ambos"
                        ? "por email y WhatsApp"
                        : sendCanal === "whatsapp"
                            ? "por WhatsApp"
                            : "por email";
                    await addDoc(collection(db, 'user_transactions'), {
                        userId: user.uid,
                        tipo: 'envio',
                        descripcion: `Envío certificado ${viaLabel} a ${destLabel}`,
                        monto: 0,
                        creditos: -sendCredits,
                        metodoPago: 'Envíos',
                        fecha: new Date(),
                        mailId,
                    });
                };
                await Promise.race([
                    creditOps(),
                    new Promise((_, reject) =>
                        setTimeout(() => reject(new Error('Timeout')), 15_000)
                    ),
                ]);
            } catch (credErr) {
                console.error('Error al descontar envío:', credErr);
            }

            let toastDesc = sendCanal === "ambos"
                ? 'Se enviaron 2 envíos certificados (email y WhatsApp) en blockchain de Polygon.'
                : 'Tu mensaje ha sido enviado y certificado en blockchain de Polygon.';
            if (uploadedAttachments.length > 0) {
                toastDesc += ` ${uploadedAttachments.length} archivo(s) adjunto(s) con hash de integridad.`;
            }
            if (phoneForWhatsApp && sendResult?.whatsappError) {
                toastDesc += ` WhatsApp: ${sendResult.whatsappError}`;
            }
            toast({
                title:
                    phoneForWhatsApp && sendResult?.whatsappError
                        ? 'Enviado (WhatsApp falló)'
                        : 'Mensaje Enviado y Certificado',
                description: toastDesc,
                variant: 'default',
            });
            skipDraftSaveRef.current = true;
            clearComposeDraft(user.uid);
            handleOpenChange(false);
            form.reset();
        } catch (e: unknown) {
            toast({
                title: "Error al enviar",
                description: e instanceof Error ? e.message : 'No se pudo enviar el mensaje',
                variant: "destructive",
            });
        } finally {
            // 🚨 SOLO RESETEAR SI ES LA MISMA EJECUCIÓN
            if (currentExecutionIdRef.current === executionId) {
                isExecutingRef.current = false;
                currentExecutionIdRef.current = null;
                setIsSending(false);
            }
        }
    }, [isSuspended, toast, user, handleOpenChange, form, selectedFiles, orgId, artEnabled, orgWaTemplate, orgWaChoiceReady]);

    const composeActions = (layout: "header" | "footer") => (
        <div
            className={
                layout === "header"
                    ? "hidden lg:flex shrink-0 flex-wrap items-center justify-end gap-2"
                    : "flex w-full flex-col-reverse gap-2 sm:w-auto sm:flex-row sm:items-center sm:justify-end"
            }
        >
            <Button
                type="button"
                variant="ghost"
                className={layout === "footer" ? "min-h-11 w-full sm:min-h-9 sm:w-auto" : "min-h-9"}
                onClick={() => handleOpenChange(false)}
            >
                Cancelar
            </Button>
            <Button
                type="submit"
                form={COMPOSE_FORM_ID}
                className={layout === "footer" ? "min-h-11 w-full sm:min-h-9 sm:w-auto" : "min-h-9"}
                disabled={isSending || isSuspended || waitingSaldo || !canAfford}
            >
                {isSending ? (
                    <>
                        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                        Enviando...
                    </>
                ) : waitingSaldo ? (
                    "Consultando saldo…"
                ) : (
                    <>
                        <PenSquare className="mr-2 h-4 w-4" />
                        {canal === "ambos"
                            ? "Enviar (2 envíos)"
                            : canal === "whatsapp"
                                ? "Enviar por WhatsApp"
                                : "Enviar por email"}
                    </>
                )}
            </Button>
        </div>
    );

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      {children ? <DialogTrigger asChild>{children}</DialogTrigger> : null}
      <DialogContent
        className="flex max-h-[min(92dvh,100%)] w-[calc(100vw-1.5rem)] max-w-4xl flex-col gap-0 overflow-hidden p-0 top-[max(0.5rem,env(safe-area-inset-top,0px))] translate-y-0 sm:top-[50%] sm:translate-y-[-50%] sm:w-full"
        onOpenAutoFocus={(event) => {
          if (typeof window !== "undefined" && window.matchMedia("(max-width: 640px)").matches) {
            event.preventDefault();
          }
        }}
        onInteractOutside={() => {
          showDraftSavedToastRef.current = true;
        }}
      >
        <form
            id={COMPOSE_FORM_ID}
            onSubmit={(event) => {
                flushRichTextToForm();
                void form.handleSubmit(onSubmit)(event);
            }}
            className="flex max-h-[min(92dvh,100%)] min-h-0 flex-1 flex-col overflow-hidden"
        >
        <DialogHeader className="shrink-0 space-y-3 border-b px-6 py-4 pr-12">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
            <div className="space-y-1 text-left">
              <DialogTitle>Redactar Nuevo Mensaje Certificado</DialogTitle>
              <DialogDescription>
                Elegí email, WhatsApp o ambos. Este mensaje se certifica en la blockchain de Polygon.
              </DialogDescription>
            </div>
            {composeActions("header")}
          </div>
        </DialogHeader>
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-4">
            <fieldset disabled={isSuspended} className="space-y-4">
                {!orgId && !waitingSaldo ? (
                    <EnviosSaldoCallout saldo={saldo} needed={creditsNeeded} onlyIfBlocked />
                ) : null}
                <div className="grid gap-2">
                    <Label>Canal de envío</Label>
                    <div className="grid grid-cols-3 gap-2">
                        {([
                            { value: "email" as const, label: "Email", icon: Mail, desc: "1 envío" },
                            { value: "whatsapp" as const, label: "WhatsApp", icon: MessageCircle, desc: "1 envío" },
                            { value: "ambos" as const, label: "Ambos", icon: Layers, desc: "2 envíos" },
                        ]).map(({ value, label, icon: Icon, desc }) => (
                            <button
                                key={value}
                                type="button"
                                onClick={() => {
                                    form.setValue("canal", value, { shouldValidate: form.formState.isSubmitted });
                                }}
                                className={`flex flex-col items-start gap-1 rounded-md border p-3 text-left transition-colors ${
                                    canal === value
                                        ? "border-primary bg-primary/5 ring-1 ring-primary"
                                        : "border-border hover:border-primary/50"
                                }`}
                            >
                                <div className="flex items-center gap-2">
                                    <Icon className="h-4 w-4 shrink-0" />
                                    <span className="text-sm font-medium">{label}</span>
                                </div>
                                <p className="text-xs text-muted-foreground">{desc}</p>
                            </button>
                        ))}
                    </div>
                    {canal === "ambos" && (
                        <div className="rounded-md border border-amber-500/40 bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:bg-amber-950/40 dark:text-amber-50">
                            <p className="font-medium">Email + WhatsApp se cobran como 2 envíos</p>
                            <p className="mt-0.5 text-xs">
                                Cada vía es un envío certificado. Te {saldo === 1 ? "queda 1 envío" : `quedan ${saldo.toLocaleString("es-AR")} envíos`}.
                                {saldo < 2 ? " Recargá el saldo para enviar por las dos vías." : ""}
                            </p>
                        </div>
                    )}
                    {waitingSaldo && (
                        <p className="text-sm text-muted-foreground">Consultando tus envíos disponibles…</p>
                    )}
                    {orgId && !waitingSaldo && !canAfford && canal !== "ambos" && (
                        <p className="text-sm text-destructive">No tenés envíos suficientes para enviar.</p>
                    )}
                </div>
                <div className="grid gap-2">
                    <Label>Tipo de mensaje</Label>
                    <p className="text-xs text-muted-foreground">
                        Define cómo se nombra en el correo (etiqueta, texto y botón). El aviso de WhatsApp no cambia.
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        {MESSAGE_KIND_OPTIONS.map(({ value, label, desc }) => (
                            <button
                                key={value}
                                type="button"
                                onClick={() => form.setValue("messageKind", value)}
                                className={`flex flex-col items-start gap-1 rounded-md border p-3 text-left transition-colors ${
                                    (form.watch("messageKind") || DEFAULT_MESSAGE_KIND) === value
                                        ? "border-primary bg-primary/5 ring-1 ring-primary"
                                        : "border-border hover:border-primary/50"
                                }`}
                            >
                                <span className="text-sm font-medium">{label}</span>
                                <span className="text-xs text-muted-foreground">{desc}</span>
                            </button>
                        ))}
                    </div>
                </div>
                {needsPhone && orgId ? (
                    <OrgWaTemplatePicker
                        orgId={orgId}
                        mode="empresa"
                        selectedName={orgWaTemplate?.templateName}
                        onSelect={(tpl) => {
                            setOrgWaTemplate(tpl);
                            setOrgWaChoiceReady(true);
                        }}
                    />
                ) : null}
                {artEnabled ? (
                    <div className="space-y-3 rounded-md border p-3">
                        <p className="text-sm font-medium">Clasificación del envío</p>
                        <p className="text-xs text-muted-foreground">
                            Las notificaciones electrónicas exigen adhesión activa. Las comunicaciones ordinarias no.
                        </p>
                        <RadioGroup
                            value={form.watch("notificationType") || ""}
                            onValueChange={(v) => form.setValue("notificationType", v === "SRT_ART" ? "SRT_ART" : "ORDINARY")}
                            className="gap-3"
                        >
                            <label className="flex items-start gap-3 text-sm">
                                <RadioGroupItem value="ORDINARY" id="compose-nt-ordinary" />
                                <span>
                                    <span className="font-medium">Comunicación ordinaria</span>
                                    <span className="block text-xs text-muted-foreground">No exige adhesión.</span>
                                </span>
                            </label>
                            <label className="flex items-start gap-3 text-sm">
                                <RadioGroupItem value="SRT_ART" id="compose-nt-srt" />
                                <span>
                                    <span className="font-medium">Notificación electrónica</span>
                                    <span className="block text-xs text-muted-foreground">Exige adhesión activa. Si no hay elegibilidad, no se envía.</span>
                                </span>
                            </label>
                        </RadioGroup>
                        {form.watch("notificationType") === "SRT_ART" ? <SrtAdhesionWarning /> : null}
                    </div>
                ) : null}
                {needsEmail && (
                <div className="grid gap-2">
                    <Label htmlFor="email-input">Correo del destinatario</Label>
                    <EmailAutocomplete
                        label=""
                        userId={user.uid}
                        value={form.watch('recipient') || ""}
                        onChange={(v) => form.setValue('recipient', v, { shouldValidate: true })}
                        onBlur={persistRecipientContact}
                        onContactSelect={(c) => {
                            if (c.telefono) form.setValue('recipientPhone', c.telefono);
                            void persistirContactoDestinatario(user.uid, c.email, c.telefono);
                        }}
                        error={form.formState.errors.recipient?.message}
                        placeholder="destinatario@ejemplo.com"
                    />
                </div>
                )}
                <div className="grid gap-2">
                    <Label htmlFor="recipientName">Nombre y apellido del destinatario</Label>
                    <Input
                        id="recipientName"
                        {...form.register("recipientName")}
                        placeholder="Juan Pérez"
                    />
                    <p className="text-xs text-muted-foreground">
                        A quién va el envío. Sale en el saludo y en la constancia.
                    </p>
                    {form.formState.errors.recipientName && (
                        <p className="text-sm text-destructive">{form.formState.errors.recipientName.message}</p>
                    )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="grid gap-2">
                        <Label htmlFor="recipientDni">DNI</Label>
                        <Input
                            id="recipientDni"
                            inputMode="numeric"
                            {...form.register("recipientDni")}
                            placeholder="30123456"
                        />
                        <p className="text-xs text-muted-foreground">Recomendado para intimaciones.</p>
                        {form.formState.errors.recipientDni && (
                            <p className="text-sm text-destructive">{form.formState.errors.recipientDni.message}</p>
                        )}
                    </div>
                    <div className="grid gap-2">
                        <Label htmlFor="recipientCuit">CUIT (opcional)</Label>
                        <Input
                            id="recipientCuit"
                            inputMode="numeric"
                            {...form.register("recipientCuit")}
                            placeholder="20-30123456-7"
                        />
                        {form.formState.errors.recipientCuit && (
                            <p className="text-sm text-destructive">{form.formState.errors.recipientCuit.message}</p>
                        )}
                    </div>
                </div>
                {needsPhone && (
                <div className="grid gap-2">
                    <Label htmlFor="recipientPhone">
                        <MessageCircle className="inline h-4 w-4 mr-2" />
                        Teléfono WhatsApp
                    </Label>
                    <Input
                        id="recipientPhone"
                        type="tel"
                        {...form.register("recipientPhone", {
                            onBlur: () => { void persistRecipientContact(); },
                        })}
                        placeholder="+54 11 1234-5678"
                    />
                    <p className="text-xs text-muted-foreground">
                        Incluí código de país. Este número es a quién le llega el WhatsApp.
                    </p>
                    {form.formState.errors.recipientPhone && (
                        <p className="text-sm text-destructive">{form.formState.errors.recipientPhone.message}</p>
                    )}
                </div>
                )}
                <div className="grid gap-2">
                    <Label htmlFor="subject">Asunto</Label>
                    <Input
                        id="subject"
                        {...form.register("subject")}
                        placeholder="Ej: Deuda Oxipilar, Aviso de vencimiento..."
                        maxLength={200}
                    />
                    <p className="text-xs text-muted-foreground">
                        {canal === "whatsapp"
                            ? "Identifica el envío en tu historial. El destinatario lo ve al abrir el enlace."
                            : "Este texto aparece en el asunto del correo que recibe el destinatario."}
                    </p>
                    {form.formState.errors.subject && (
                        <p className="text-sm text-destructive">{form.formState.errors.subject.message}</p>
                    )}
                </div>
                <div className="grid gap-2">
                    <Label htmlFor="content">Contenido del Mensaje</Label>
                    <RichTextEditor
                        value={form.watch("content")}
                        disabled={isSuspended || isSending}
                        onChange={(value) => {
                            form.setValue("content", value, {
                                shouldDirty: true,
                                shouldValidate: form.formState.isSubmitted,
                            });
                        }}
                        onBlur={() => form.trigger("content")}
                    />
                    <p className="text-xs text-muted-foreground">
                        Permite negrita, cursiva, subrayado, listas, citas, enlaces y alineación. Al pegar desde Word, Gmail o Google Docs se conserva el formato compatible.
                    </p>
                    {form.formState.errors.content && <p className="text-sm text-destructive">{form.formState.errors.content.message}</p>}
                </div>

                {/* Sección de Archivos Adjuntos */}
                <div className="space-y-4">
                    <PDFUpload
                        onFileSelect={(files) => {
                            setSelectedFiles(files);
                            form.setValue('attachments', files);
                        }}
                        maxFiles={3}
                        maxSizeMB={10}
                    />
                </div>
            </fieldset>
            </div>

            <DialogFooter className="shrink-0 gap-2 border-t bg-background px-6 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] flex-row justify-end">
                {composeActions("footer")}
            </DialogFooter>
        {isSuspended && (
            <div className="shrink-0 border-t px-6 py-3 text-center text-sm text-destructive bg-destructive/10">
                Tu cuenta está suspendida. No puedes enviar nuevos mensajes.
            </div>
        )}
        </form>
      </DialogContent>
    </Dialog>
  )
}
