import prisma from '../config/database';
import { Prisma } from '@prisma/client';
import { CreateOrderDTO, UpdateOrderDTO, OrderResponse, PaginationParams, PaginatedResponse } from '../types';
import { SupplierService } from './supplier.service';
import { CreditService } from './credit.service';
import { AppError } from '../middleware/error.middleware';
import { getReceiptFileNames, buildReceiptUrls } from '../utils/receiptUrls';
import { getInvoiceFileNames, buildInvoiceUrls } from '../utils/invoiceUrls';

const supplierService = new SupplierService();
const creditService = new CreditService();

export class OrderService {
  async createOrder(
    data: CreateOrderDTO,
    userId: number,
    organizacionId: number,
    invoiceFileNames: string[] = [],
    invoiceFilePaths?: string[]
  ): Promise<OrderResponse> {
    const { supplierId, amount, dispatchDate, creditDays } = data;
    const surplusAmountToApply = Number(data.surplusAmountToApply ?? 0);
    const invoiceNames = (invoiceFileNames || []).slice(0, 2);

    if (!organizacionId) {
      throw new AppError('Organización requerida', 400);
    }

    // Verificar que el proveedor existe en la organización
    const supplier = await prisma.supplier.findFirst({
      where: { id: supplierId, organizacionId }
    });

    if (!supplier) {
      throw new AppError('Proveedor no encontrado', 404);
    }

    // Validaciones del saldo excedente a aplicar
    if (surplusAmountToApply > 0) {
      if (surplusAmountToApply > amount) {
        throw new AppError(
          'El saldo excedente a aplicar no puede ser mayor al monto de la nueva deuda',
          400
        );
      }
      const totalAvailableCredit = await creditService.getTotalAvailableCredit(supplierId, organizacionId);
      if (surplusAmountToApply > totalAvailableCredit) {
        throw new AppError(
          `El saldo excedente a aplicar (${surplusAmountToApply}) supera el saldo excedente disponible del proveedor (${totalAvailableCredit.toFixed(2)})`,
          400
        );
      }
    }

    // Calcular fecha de vencimiento
    const dispatch = new Date(dispatchDate);
    const dueDate = new Date(dispatch);
    dueDate.setDate(dueDate.getDate() + creditDays);

    const remainingDebtAmount = amount - surplusAmountToApply;
    const debtStatus = remainingDebtAmount <= 0 ? 'PAID' : 'PENDING';
    const debtAmountToAddToSupplier = remainingDebtAmount; // lo que realmente suma a la deuda total del proveedor

    const { order, debt } = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      // Crear pedido
      const newOrder = await tx.order.create({
        data: {
          organizacionId,
          supplierId,
          amount,
          dispatchDate: dispatch,
          creditDays,
          dueDate,
          createdBy: userId,
          ...(invoiceNames.length > 0 && {
            invoiceFiles: invoiceNames as unknown as Prisma.InputJsonValue
          })
        },
        include: {
          supplier: {
            select: {
              id: true,
              companyName: true,
              taxId: true,
              phone: true
            }
          },
          createdByUser: {
            select: {
              id: true,
              nombre: true,
              email: true
            }
          }
        }
      });

      // Crear deuda: remainingAmount ya descontando el excedente aplicado
      const newDebt = await tx.debt.create({
        data: {
          organizacionId,
          orderId: newOrder.id,
          supplierId,
          title: data.title ?? null,
          initialAmount: amount,
          remainingAmount: remainingDebtAmount,
          surplusAmountAtCreation: surplusAmountToApply > 0 ? surplusAmountToApply : null,
          dueDate,
          status: debtStatus
        }
      });

      // Actualizar total de deuda del proveedor (solo lo que no se cubrió con excedente)
      if (debtAmountToAddToSupplier > 0) {
        await tx.supplier.update({
          where: { id: supplierId },
          data: {
            totalDebt: { increment: debtAmountToAddToSupplier },
            status: 'PENDING'
          }
        });
      }

      return { order: newOrder, debt: newDebt };
    });

    // Reconciliar créditos para reflejar correctamente el surplusAmountAtCreation aplicado
    if (surplusAmountToApply > 0) {
      console.log(`🔄 Reconciliando créditos del proveedor #${supplierId} tras crear pedido con excedente...`);
      await creditService.reconcileSupplierCredits(supplierId, undefined, organizacionId);
      console.log('✅ Créditos reconciliados');
    }

    return {
      id: order.id,
      supplierId: order.supplierId,
      supplier: order.supplier,
      amount: Number(order.amount),
      dispatchDate: order.dispatchDate,
      creditDays: order.creditDays,
      dueDate: order.dueDate,
      createdBy: order.createdBy,
      createdAt: order.createdAt,
      updatedAt: order.updatedAt,
      title: debt.title ?? null,
      invoiceFiles: buildInvoiceUrls(order.id, getInvoiceFileNames(order)),
      debt: {
        id: debt.id,
        status: debt.status,
        remainingAmount: Number(debt.remainingAmount),
        initialAmount: Number(debt.initialAmount),
        surplusAmountAtCreation: debt.surplusAmountAtCreation != null ? Number(debt.surplusAmountAtCreation) : null,
        dueDate: debt.dueDate,
        title: debt.title ?? undefined,
        createdAt: debt.createdAt,
        updatedAt: debt.updatedAt,
        payments: [] // Al crear la orden, aún no hay pagos
      }
    };
  }

  async getOrderById(id: number, organizacionId: number): Promise<OrderResponse | null> {
    const order = await prisma.order.findFirst({
      where: { id, organizacionId },
      include: {
        supplier: {
          select: {
            id: true,
            companyName: true,
            taxId: true,
            phone: true
          }
        },
        debt: {
          include: {
            payments: {
              where: {
                deletedAt: null // Excluir pagos eliminados por defecto
              },
              include: {
                createdByUser: {
                  select: {
                    id: true,
                    nombre: true,
                    email: true
                  }
                },
                deletedByUser: {
                  select: {
                    id: true,
                    nombre: true,
                    email: true
                  }
                }
              },
              orderBy: {
                createdAt: 'desc'
              }
            }
          }
        }
      }
    });

    if (!order) {
      return null;
    }

    return {
      id: order.id,
      supplierId: order.supplierId,
      supplier: order.supplier,
      amount: Number(order.amount),
      dispatchDate: order.dispatchDate,
      creditDays: order.creditDays,
      dueDate: order.dueDate,
      createdBy: order.createdBy,
      createdAt: order.createdAt,
      updatedAt: order.updatedAt,
      title: order.debt?.title ?? null,
      invoiceFiles: buildInvoiceUrls(order.id, getInvoiceFileNames(order)),
      debt: order.debt ? {
        id: order.debt.id,
        status: order.debt.status,
        remainingAmount: Number(order.debt.remainingAmount),
        initialAmount: Number(order.debt.initialAmount),
        surplusAmountAtCreation: order.debt.surplusAmountAtCreation != null ? Number(order.debt.surplusAmountAtCreation) : null,
        dueDate: order.debt.dueDate,
        title: order.debt.title ?? undefined,
        createdAt: order.debt.createdAt,
        updatedAt: order.debt.updatedAt,
        payments: order.debt.payments.map((p: any) => ({
          id: p.id,
          debtId: p.debtId,
          supplierId: p.supplierId,
          supplier: order.supplier,
          amount: Number(p.amount),
          paymentMethod: p.paymentMethod,
          senderName: p.senderName,
          senderEmail: p.senderEmail,
          confirmationNumber: p.confirmationNumber,
          paymentDate: p.paymentDate,
          receiptFiles: buildReceiptUrls(p.id, getReceiptFileNames(p)),
          verified: p.verified,
          createdBy: p.createdBy,
          deletedAt: p.deletedAt || null,
          deletedBy: p.deletedBy || null,
          deletedByUser: p.deletedByUser ? {
            id: p.deletedByUser.id,
            nombre: p.deletedByUser.nombre,
            email: p.deletedByUser.email
          } : null,
          deletionReason: p.deletionReason || null,
          createdAt: p.createdAt,
          updatedAt: p.updatedAt
        }))
      } : undefined
    };
  }

  async getOrdersBySupplier(
    supplierId: number,
    organizacionId: number,
    params?: PaginationParams
  ): Promise<PaginatedResponse<OrderResponse>> {
    const page = params?.page || 1;
    const limit = params?.limit || 10;
    const skip = (page - 1) * limit;

    const [orders, total] = await Promise.all([
      prisma.order.findMany({
        where: { supplierId, organizacionId },
        include: {
          supplier: {
            select: {
              id: true,
              companyName: true,
              taxId: true,
              phone: true
            }
          },
          debt: {
            select: {
              id: true,
              status: true,
              remainingAmount: true,
              initialAmount: true,
              dueDate: true,
              title: true,
              createdAt: true,
              updatedAt: true
            }
          }
        },
        orderBy: {
          createdAt: 'desc'
        },
        skip,
        take: limit
      }),
      prisma.order.count({ where: { supplierId, organizacionId } })
    ]);

    return {
      data: orders.map((order: any) => ({
        id: order.id,
        supplierId: order.supplierId,
        supplier: order.supplier,
        amount: Number(order.amount),
        dispatchDate: order.dispatchDate,
        creditDays: order.creditDays,
        dueDate: order.dueDate,
        createdBy: order.createdBy,
        createdAt: order.createdAt,
        updatedAt: order.updatedAt,
        title: order.debt?.title ?? null,
        invoiceFiles: buildInvoiceUrls(order.id, getInvoiceFileNames(order)),
        debt: order.debt ? {
          id: order.debt.id,
          status: order.debt.status,
          remainingAmount: Number(order.debt.remainingAmount),
          initialAmount: Number(order.debt.initialAmount),
          surplusAmountAtCreation: order.debt.surplusAmountAtCreation != null ? Number(order.debt.surplusAmountAtCreation) : null,
          dueDate: order.debt.dueDate,
          title: order.debt.title ?? undefined,
          createdAt: order.debt.createdAt,
          updatedAt: order.debt.updatedAt
        } : undefined
      })),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit)
      }
    };
  }

  async getAllOrders(organizacionId: number, params?: PaginationParams): Promise<PaginatedResponse<OrderResponse>> {
    const page = params?.page || 1;
    const limit = params?.limit || 10;
    const skip = (page - 1) * limit;

    const [orders, total] = await Promise.all([
      prisma.order.findMany({
        where: { organizacionId },
        include: {
          supplier: {
            select: {
              id: true,
              companyName: true,
              taxId: true,
              phone: true
            }
          },
          debt: {
            select: {
              id: true,
              status: true,
              remainingAmount: true,
              initialAmount: true,
              dueDate: true,
              title: true,
              createdAt: true,
              updatedAt: true
            }
          }
        },
        orderBy: {
          createdAt: 'desc'
        },
        skip,
        take: limit
      }),
      prisma.order.count({ where: { organizacionId } })
    ]);

    return {
      data: orders.map((order: any) => ({
        id: order.id,
        supplierId: order.supplierId,
        supplier: order.supplier,
        amount: Number(order.amount),
        dispatchDate: order.dispatchDate,
        creditDays: order.creditDays,
        dueDate: order.dueDate,
        createdBy: order.createdBy,
        createdAt: order.createdAt,
        updatedAt: order.updatedAt,
        title: order.debt?.title ?? null,
        invoiceFiles: buildInvoiceUrls(order.id, getInvoiceFileNames(order)),
        debt: order.debt ? {
          id: order.debt.id,
          status: order.debt.status,
          remainingAmount: Number(order.debt.remainingAmount),
          initialAmount: Number(order.debt.initialAmount),
          surplusAmountAtCreation: order.debt.surplusAmountAtCreation != null ? Number(order.debt.surplusAmountAtCreation) : null,
          dueDate: order.debt.dueDate,
          title: order.debt.title ?? undefined,
          createdAt: order.debt.createdAt,
          updatedAt: order.debt.updatedAt
        } : undefined
      })),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit)
      }
    };
  }

  /**
   * Actualizar una orden
   * Permite actualizar dispatchDate, creditDays, amount, título y/o el saldo excedente aplicado a la deuda
   * Recalcula automáticamente dueDate y sincroniza con la deuda asociada
   */
  async updateOrder(
    orderId: number,
    organizacionId: number,
    data: UpdateOrderDTO & {
      invoiceFileNames?: string[] | null;
      invoiceFilePaths?: string[];
      existingInvoiceFileNames?: string[];
      removeInvoice?: boolean;
    }
  ): Promise<OrderResponse> {
    try {
      console.log(`🔄 Actualizando orden ${orderId} con datos:`, data);

      // 1. Obtener la orden actual con su deuda asociada y pagos
      const currentOrder = await prisma.order.findFirst({
        where: { id: orderId, organizacionId },
        include: {
          supplier: {
            select: {
              id: true,
              companyName: true,
              taxId: true,
              phone: true,
              totalDebt: true,
              status: true
            }
          },
          debt: {
            include: {
              payments: {
                where: {
                  deletedAt: null
                }
              }
            }
          }
        }
      });

      if (!currentOrder) {
        throw new AppError('Orden no encontrada', 404);
      }

      const oldAmount = Number(currentOrder.amount);
      const oldSurplus = Number(currentOrder.debt?.surplusAmountAtCreation ?? 0);
      const surplusFieldPresent = data.surplusAmountToApply !== undefined;
      const newSurplusTotal = surplusFieldPresent ? Number(data.surplusAmountToApply) : oldSurplus;
      const surplusAmtChanged =
        surplusFieldPresent && Math.abs(newSurplusTotal - oldSurplus) > 1e-9;

      // 2. Calcular las facturas resultantes (máx. 2)
      const oldInvoiceNames = getInvoiceFileNames(currentOrder);
      let newInvoiceNames = oldInvoiceNames;

      if (data.removeInvoice || data.invoiceFileNames === null) {
        newInvoiceNames = [];
      } else if (Array.isArray(data.invoiceFileNames) && data.invoiceFileNames.length > 0) {
        newInvoiceNames = data.invoiceFileNames.slice(0, 2);
      } else if (data.existingInvoiceFileNames !== undefined) {
        const oldSet = new Set(oldInvoiceNames);
        newInvoiceNames = data.existingInvoiceFileNames
          .filter((name) => oldSet.has(name))
          .slice(0, 2);
      }

      const invoiceChanged =
        JSON.stringify(newInvoiceNames) !== JSON.stringify(oldInvoiceNames);

      // 3. Validar que al menos un campo se esté actualizando
      const currentTitle = currentOrder.debt?.title ?? null;
      const newTitle = data.title !== undefined ? data.title : null;
      const hasChanges =
        (data.dispatchDate !== undefined &&
          new Date(data.dispatchDate).getTime() !== new Date(currentOrder.dispatchDate).getTime()) ||
        (data.creditDays !== undefined && data.creditDays !== currentOrder.creditDays) ||
        (data.amount !== undefined && data.amount !== oldAmount) ||
        (data.title !== undefined && newTitle !== currentTitle) ||
        surplusAmtChanged ||
        invoiceChanged;

      if (!hasChanges) {
        throw new AppError('No se han realizado cambios en la orden', 400);
      }

      // 3. Validar amount si se proporciona
      if (data.amount !== undefined && data.amount <= 0) {
        throw new AppError('El monto debe ser mayor a 0', 400);
      }

      // 4. Calcular nuevos valores
      const newDispatchDate = data.dispatchDate
        ? new Date(data.dispatchDate)
        : new Date(currentOrder.dispatchDate);

      const newCreditDays = data.creditDays !== undefined ? data.creditDays : currentOrder.creditDays;

      const newAmount = data.amount !== undefined ? data.amount : oldAmount;

      if (surplusFieldPresent) {
        if (!currentOrder.debt) {
          throw new AppError('La orden no tiene deuda asociada; no se puede ajustar el saldo excedente', 400);
        }
        if (!Number.isFinite(newSurplusTotal)) {
          throw new AppError('El saldo excedente indicado no es un número válido', 400);
        }
        if (newSurplusTotal < 0) {
          throw new AppError('El saldo excedente a aplicar no puede ser negativo', 400);
        }
        if (newSurplusTotal > newAmount) {
          throw new AppError(
            'El saldo excedente a aplicar no puede ser mayor al monto del pedido',
            400
          );
        }
        if (surplusAmtChanged) {
          const deltaSurplus = newSurplusTotal - oldSurplus;
          if (deltaSurplus > 0) {
            const totalAvailableCredit = await creditService.getTotalAvailableCredit(
              currentOrder.supplierId,
              organizacionId
            );
            if (deltaSurplus > totalAvailableCredit) {
              throw new AppError(
                `El incremento de saldo excedente (${deltaSurplus.toFixed(2)}) supera el saldo excedente disponible del proveedor (${totalAvailableCredit.toFixed(2)})`,
                400
              );
            }
          }
        }
      }

      // 5. Recalcular dueDate = dispatchDate + creditDays
      const newDueDate = new Date(newDispatchDate);
      newDueDate.setDate(newDueDate.getDate() + newCreditDays);

      console.log(`📅 Cálculo de fechas:`, {
        oldDispatchDate: currentOrder.dispatchDate,
        newDispatchDate: newDispatchDate,
        oldCreditDays: currentOrder.creditDays,
        newCreditDays: newCreditDays,
        oldDueDate: currentOrder.dueDate,
        newDueDate: newDueDate
      });

      const amountChanged = data.amount !== undefined && data.amount !== oldAmount;
      let debtUpdateData: any = { dueDate: newDueDate };
      if (data.title !== undefined) {
        debtUpdateData.title = data.title;
      }

      if ((amountChanged || surplusAmtChanged) && currentOrder.debt) {
        const oldRemainingAmount = Number(currentOrder.debt.remainingAmount);
        const difference = newAmount - oldAmount;
        const surplusDelta = surplusAmtChanged ? newSurplusTotal - oldSurplus : 0;
        const newRemainingAmount = Math.max(0, oldRemainingAmount + difference - surplusDelta);

        const newDebtStatus: 'PENDING' | 'PARTIALLY_PAID' | 'PAID' | 'OVERDUE' =
          newRemainingAmount <= 0 ? 'PAID' : 'PENDING';

        debtUpdateData = {
          ...debtUpdateData,
          remainingAmount: newRemainingAmount,
          status: newDebtStatus
        };
        if (amountChanged) {
          debtUpdateData.initialAmount = newAmount;
        }
        if (surplusAmtChanged) {
          debtUpdateData.surplusAmountAtCreation = newSurplusTotal > 0 ? newSurplusTotal : null;
        }

        console.log(`💰 Actualización de deuda en orden:`, {
          oldAmount: oldAmount.toFixed(2),
          newAmount: newAmount.toFixed(2),
          amountDifference: difference.toFixed(2),
          oldSurplus: oldSurplus.toFixed(2),
          newSurplus: newSurplusTotal.toFixed(2),
          surplusDelta: surplusDelta.toFixed(2),
          oldRemainingAmount: oldRemainingAmount.toFixed(2),
          newRemainingAmount: newRemainingAmount.toFixed(2),
          newDebtStatus: newDebtStatus
        });
      }

      // 6. Actualizar en una transacción para mantener consistencia
      const updatedOrder = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
        const orderUpdateData: any = {
          dispatchDate: newDispatchDate,
          creditDays: newCreditDays,
          dueDate: newDueDate
        };

        if (amountChanged) {
          orderUpdateData.amount = newAmount;
        }

        if (invoiceChanged) {
          orderUpdateData.invoiceFiles =
            newInvoiceNames.length > 0
              ? (newInvoiceNames as unknown as Prisma.InputJsonValue)
              : Prisma.DbNull;
        }

        const order = await tx.order.update({
          where: { id: orderId },
          data: orderUpdateData,
          include: {
            supplier: {
              select: {
                id: true,
                companyName: true,
                taxId: true,
                phone: true
              }
            }
          }
        });

        if (currentOrder.debt) {
          await tx.debt.update({
            where: { orderId: orderId },
            data: debtUpdateData
          });
          console.log(`✅ Deuda ${currentOrder.debt.id} actualizada`);
        }

        if (amountChanged || surplusAmtChanged) {
          // Obtener todas las deudas del proveedor
          const allDebtsForSupplier = await tx.debt.findMany({
            where: {
              supplierId: currentOrder.supplierId
            },
            select: {
              remainingAmount: true
            }
          });

          const newTotalDebt = allDebtsForSupplier.reduce((sum: number, debt: any) => {
            return sum + Math.max(0, Number(debt.remainingAmount));
          }, 0);

          // El status del proveedor se calcula automáticamente: PENDING si totalDebt > 0, COMPLETED si totalDebt === 0
          const supplierStatus: 'PENDING' | 'COMPLETED' = newTotalDebt > 0 ? 'PENDING' : 'COMPLETED';

          await tx.supplier.update({
            where: { id: currentOrder.supplierId },
            data: {
              totalDebt: newTotalDebt,
              status: supplierStatus
            }
          });

          console.log(`💰 Proveedor ${currentOrder.supplierId} actualizado:`, {
            oldTotalDebt: Number(currentOrder.supplier.totalDebt).toFixed(2),
            newTotalDebt: newTotalDebt.toFixed(2),
            oldStatus: currentOrder.supplier.status,
            newStatus: supplierStatus
          });
        }

        return order;
      });

      // Eliminar del disco las facturas que ya no se conservan
      if (invoiceChanged) {
        const { env } = await import('../config/env');
        const fs = await import('fs');
        const path = await import('path');
        const toRemove = oldInvoiceNames.filter((name) => !newInvoiceNames.includes(name));
        for (const name of toRemove) {
          try {
            const primaryPath = path.resolve(env.UPLOAD_PATH, `org-${organizacionId}`, 'invoice', name);
            const filePath = fs.existsSync(primaryPath)
              ? primaryPath
              : path.resolve(env.UPLOAD_PATH, 'invoice', name);
            if (fs.existsSync(filePath)) {
              fs.unlinkSync(filePath);
              console.log('🗑️ Factura eliminada:', name);
            }
          } catch (fileError: any) {
            console.error('⚠️ Error al eliminar factura:', fileError.message);
          }
        }
      }

      // Reconciliar créditos si cambió el saldo excedente aplicado
      if (surplusAmtChanged) {
        console.log(`🔄 Reconciliando créditos del proveedor #${currentOrder.supplierId} tras actualizar excedente...`);
        await creditService.reconcileSupplierCredits(currentOrder.supplierId, undefined, organizacionId);
        console.log('✅ Créditos reconciliados');
      }

      console.log(`✅ Orden ${orderId} actualizada en BD`);

      // 6. Obtener la orden completa con su deuda para construir la respuesta
      const orderWithDebt = await prisma.order.findFirst({
        where: { id: orderId, organizacionId },
        include: {
          supplier: {
            select: {
              id: true,
              companyName: true,
              taxId: true,
              phone: true
            }
          },
          debt: {
            include: {
              payments: {
                where: {
                  deletedAt: null
                },
                include: {
                  createdByUser: {
                    select: {
                      id: true,
                      nombre: true,
                      email: true
                    }
                  },
                  deletedByUser: {
                    select: {
                      id: true,
                      nombre: true,
                      email: true
                    }
                  }
                },
                orderBy: {
                  createdAt: 'desc'
                }
              }
            }
          }
        }
      });

      if (!orderWithDebt) {
        throw new AppError('Error al obtener la orden actualizada', 500);
      }

      // 7. Construir respuesta en el formato OrderResponse
      return {
        id: orderWithDebt.id,
        supplierId: orderWithDebt.supplierId,
        supplier: orderWithDebt.supplier,
        amount: Number(orderWithDebt.amount),
        dispatchDate: orderWithDebt.dispatchDate,
        creditDays: orderWithDebt.creditDays,
        dueDate: orderWithDebt.dueDate,
        createdBy: orderWithDebt.createdBy,
        createdAt: orderWithDebt.createdAt,
        updatedAt: orderWithDebt.updatedAt,
        title: orderWithDebt.debt?.title ?? null,
        invoiceFiles: buildInvoiceUrls(orderWithDebt.id, getInvoiceFileNames(orderWithDebt)),
        debt: orderWithDebt.debt ? {
          id: orderWithDebt.debt.id,
          status: orderWithDebt.debt.status,
          remainingAmount: Number(orderWithDebt.debt.remainingAmount),
          initialAmount: Number(orderWithDebt.debt.initialAmount),
          surplusAmountAtCreation: orderWithDebt.debt.surplusAmountAtCreation != null ? Number(orderWithDebt.debt.surplusAmountAtCreation) : null,
          dueDate: orderWithDebt.debt.dueDate,
          title: orderWithDebt.debt.title ?? undefined,
          createdAt: orderWithDebt.debt.createdAt,
          updatedAt: orderWithDebt.debt.updatedAt,
          payments: orderWithDebt.debt.payments.map((p: any) => ({
            id: p.id,
            debtId: p.debtId,
            supplierId: p.supplierId,
            supplier: orderWithDebt.supplier,
            amount: Number(p.amount),
            paymentMethod: p.paymentMethod,
            senderName: p.senderName,
            senderEmail: p.senderEmail,
            confirmationNumber: p.confirmationNumber,
            paymentDate: p.paymentDate,
            receiptFiles: buildReceiptUrls(p.id, getReceiptFileNames(p)),
            verified: p.verified,
            createdBy: p.createdBy,
            deletedAt: p.deletedAt || null,
            deletedBy: p.deletedBy || null,
            deletedByUser: p.deletedByUser ? {
              id: p.deletedByUser.id,
              nombre: p.deletedByUser.nombre,
              email: p.deletedByUser.email
            } : null,
            deletionReason: p.deletionReason || null,
            createdAt: p.createdAt,
            updatedAt: p.updatedAt
          }))
        } : undefined
      };
    } catch (error: any) {
      console.error(`❌ Error al actualizar orden ${orderId}:`, error);
      throw error;
    }
  }
}

